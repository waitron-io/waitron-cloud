# Cloud account signup

You can create a Cloud account independently of a venue. Use the
bilingual portal to verify your email and set your password.

## Journey and boundary

1. Supply your email address. The backend commits a verification request and an
   encrypted pending email together. The request result is `accepted`, without
   contacting the mail provider. Verification records store the random 32-byte token
   as a SHA-256 hash; the queue holds its encrypted delivery copy until delivery ends.
   No account or password exists yet.
2. Open the link and set your password. The link lasts 30 minutes and works
   once. Opening it displays the form. Submitting it creates your verified account.
3. Sign in and enter the code sent to your email. Open **Account** to register
   a business or accept a transfer sent to your verified email.

Do not accept a password before proving email ownership. This prevents a third party
from supplying a password for someone else's signup. Existing email accounts are
never replaced, joined or re-enabled by this flow. Completion with an existing email
fails without changing its password or memberships. After a lost completion reply,
sign in with the chosen password; replaying the link never issues a new session.

You can receive up to three verification emails per address per UTC day, at least
five minutes apart. A later request keeps any earlier unexpired link usable. Whichever link first creates the
account wins. Other links cannot add organisations or reset its password. Delivery
happens after the transaction commits. The [email worker](email-delivery-implementation.md)
retries failures and resumes abandoned work after a restart. You can request another
link after the cooldown if delivery exhausts its retries or the link expires. A
production email provider is not connected yet.

By default, a connection can request five sign-up emails per hour and finish five
new accounts per UTC day. Each private email domain can finish five per day across
connections. The [account API guide](../packages/account-http/README.md) lists the
public email domains exempt from that cap. If your connection hits its hourly
limit, try again later or use another connection. If you hit the daily connection
limit while setting your password, you can try another connection with the same
link before it expires. Request a fresh link tomorrow if you need to wait out the
daily connection or email-domain limit.
Above ten completed sign-ups in one UTC day, Cloud logs a warning and queues a
notice for its configured verified operator. The warning leaves sign-up available.

Use the existing password hash format. New passwords require 15 characters and allow
spaces and Unicode, up to 1024 UTF-8 bytes. Public deployment also needs a compromised
password check, ingress bot controls and the chosen additional authentication factors.
The [bilingual portal](../README.md#run-the-account-portal) now supplies the account screens. The [account HTTP API](../packages/account-http/README.md)
implements request limits, secure cookies, Origin/CSRF checks and recovery. The email adapter receives
a bearer secret: do not return it to the requesting browser or put it in logs. The
link must use a configured trusted HTTPS origin and avoid referrer leakage.

## Implementation and checks

1. Add a migration for verification requests, profile fields, email-verification
   evidence and owner membership. Keep prior migrations unchanged.
2. Write failing PostgreSQL tests for verification, generic request results, cooldown,
   expiry after contention, replay, existing-account protection and atomic creation.
3. Implement the signup store with a transactional email queue and existing identity
   helpers. Test delivery failures and login after signup with a capture adapter.
4. Check that concurrent links for the same email create a single account.

The backend now has an account HTTP adapter. The existing trusted account-provisioning path remains
responsible for its own email-ownership checks; it is not a public signup endpoint.
These account flows do not change Waitron or configure a production email provider.

The token and password rules follow the applicable guidance in the
[OWASP authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
and [single-use email token](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)
checklists. Public ingress, browser behaviour and deployment checks remain separate gates.

## Manage your businesses

Open **Account** to see your businesses grouped by their shared name, including
businesses without venues. Use **Register a business** to add its legal name,
tax number and country. If you can register businesses under more than one
name, choose one. Retrying the same name and tax number keeps one business.
Cloud refuses details that conflict with an existing registration
for that tax number. If you have no group yet, Cloud uses the name of your
first business as the shared name.

Choose a country served by this Cloud. If it refuses the country, change your selection
and retry with the same details. An older account with one business and no
venues can fill its missing tax number using its existing legal name and country.

Use **Name for all your businesses** to rename the group. Each business keeps its own
legal name and tax number. The [Account browser check](../apps/portal/test/account-businesses-browser.test.ts)
covers business registration and rename.

## Hand over an existing business

When someone else takes over your business, open **Account → Transfer ownership**.
Under **Businesses to transfer**, choose the shared name. Enter the recipient’s
email and press **Send transfer**.
Check the address, businesses and venues in the window. The transfer includes
every business under that name. Press **Send transfer** to confirm.
If Cloud asks you to verify your identity, the offer goes out when you finish
that check.

The recipient has 24 hours to **Accept** or **Refuse**. You can withdraw a
pending offer with **Cancel transfer**. Each choice asks for confirmation.
The invitation always uses the same wording, including for an unavailable address.
It does not tell you whether that address has an account.

To accept, the recipient signs in and reviews the offer on the first page or on **Account**.
They need a passkey or an authenticator app. Activating an app ends their
session, so they save their recovery codes and sign in again before accepting.
When they accept, they become the sole owner of all the businesses in the offer.
You lose access to those businesses and keep access to the others. The venue’s paired
machines keep their existing access.
Old support approvals are revoked; translation consent and
queued or running translation work stop. Handing the business back does not
restore those approvals. The venues' [email goes on](transactional-email-relay-contract.md#a-connected-box-may-send)
from the standard sender. Close any unfinished backup recovery or replacement first.

Choose **Refresh transfers** if a reply is lost. The offer’s saved state shows whether
acceptance or cancellation won. Password, email and proof changes cancel pending
offers, except the recipient’s first required enrollment.

## Recover after losing every sign-in method

Open your reset-mail link and choose **Lost your
sign-in method?** Select a currently paired box from your business. A local
administrator approves or refuses the exact request in that box’s Cloud services
screen. Check the approval, set a new password and enroll a new app or passkey.
The original link’s 30-minute deadline includes finding the administrator.

The box proves access only to its own group of businesses. Approval limits
your account to that group. Later sign-ins, recovery codes and ordinary password resets keep that
restriction. Your other memberships and independently authorised venue services
remain intact.

If no box in your account's allowed scope has contacted Cloud in the last 15
minutes, choose **Start email recovery**. Cloud sends a warning to your verified
address. The warning contains a link to cancel the attempt. Wait 72 hours after
the warning is sent, then request a new reset link and choose **Lost your sign-in
method?** again. Finish within seven days of starting. If a box comes back online
before you finish, it can approve recovery immediately.

Email recovery keeps your memberships and any existing limits on which businesses you can access.
Set a new password and add a new passkey or authenticator app before opening your
account. This option requires a verified customer account with a password.
Platform accounts use their existing sign-in policy. The browser tests exercise
both paths with the local Cloud server.
[Browser recovery tests](../apps/portal/test/owner-recovery-browser.test.ts)

## Accept a business transfer

Open the invitation to see what the transfer includes and where to accept it.
Choose **Account** if you are already signed in, or **Sign in** if you have an
account. If you need an account, choose **Create an account** and verify the
email address the invitation was sent to.
Set your password and sign in. Creating an account attaches live offers sent
to your verified address. Open **Account**, enroll an app or passkey and
choose **Accept**. Confirm the transfer, then verify your identity if asked.

If the transfer is cancelled or expires, ask the sender for a new offer and
accept it from your existing account. You can also register a business you
own from **Account**. Resetting your password cancels pending offers.

The focused local PostgreSQL and browser checks are:

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test test/owner-transfer.test.ts
node scripts/test-postgres.mjs exec pnpm --dir apps/portal exec node --test test/owner-transfer-browser.test.ts
```
