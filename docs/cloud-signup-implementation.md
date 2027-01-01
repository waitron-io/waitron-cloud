# Cloud account signup

You can create a Cloud account independently of a venue. Use the
bilingual portal to verify your email and set your password.

## Before releasing migration 155 to es.waitron.io

Ask the owner to run this read-only check before release. If the count is above zero,
hold the release. Migration 155 refuses groups that contain several businesses.
See the shared groups upgrade case in [owner-transfer.test.ts](../packages/registration/test/owner-transfer.test.ts).

```sql
SELECT count(*) FROM (SELECT organisation_id FROM legal_businesses GROUP BY organisation_id HAVING count(*) > 1) AS shared;
```

## Journey and boundary

1. Supply your email address. The backend commits a verification request and an
   encrypted pending email together. The request result is `accepted`, without
   contacting the mail provider. Verification records store the random 32-byte token
   as a SHA-256 hash; the queue holds its encrypted delivery copy until delivery ends.
   No account or password exists yet.
2. Open the link and set your password. The link lasts 30 minutes and works
   once. Opening it displays the form. Submitting it creates your verified account.
3. Sign in and enter the code sent to your email. Open **Business** to register
   a business. You can also accept a transfer sent to your verified email.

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

Open **Business** to see your tax ID and the venues that belong to your
business. If you have more than one business, open **Businesses** and choose
one from the list.

You can register a business before you connect a venue. Choose **Add business**
on **Business** or, if you have several businesses, on the **Businesses** list.
Enter its legal name and tax ID. The window shows the country this Cloud serves.

Each business stands alone. If you have two businesses and transfer one,
you keep the other and its venues.

If you lose the reply, you can submit the same details again without adding
a second business. If the business was already on the page, you see a message
under **Tax ID**. If your account has just one business with no venues
and no tax ID, enter its existing legal name and its tax ID to fill the gap.

## Hand over an existing business

When someone else takes over your business, open **Business**. If you see
**Businesses**, choose the business from the list. Choose **Transfer business**
under its tax ID.

Enter the recipient’s email and press **Continue**. Check the address, the
business and its venues in the window. You lose access to them when
the recipient accepts. Cloud also clears each venue’s email address and email
domain and removes the payment method and the choice of paid plan.
Press **Send transfer** to confirm.
If Cloud asks you to verify your identity, the offer goes out when you finish
that check.

The recipient has 24 hours to **Accept** or **Refuse**. You can withdraw a
pending offer with **Cancel transfer**. Each choice asks for confirmation.
The invitation and the emails confirming acceptance or cancellation name the
business. Sending an invitation does not tell you whether that address has an account. If you add another business while the offer
is open, you keep it when the recipient accepts.
For past offers, you see the other person’s email address and the invitation date.

To accept, the recipient signs in and reviews the offer on the first page.
They need a passkey or an authenticator app. Activating an app ends their
session, so they save their recovery codes and sign in again before accepting.
When they accept, they become the sole owner of the business.
You keep access to your other businesses. The venue’s paired
machines keep their existing access.
Old support approvals are revoked; translation consent and
queued or running translation work stop. Handing the business back does not
restore those approvals. The venues' [email goes on](transactional-email-relay-contract.md#a-connected-box-may-send)
from the standard sender. Close any unfinished backup recovery or replacement first.

If you lose a reply, choose **Refresh** beside the Business page title. The offer shows whether
acceptance or cancellation won. Password, email and proof changes cancel pending
offers, except the recipient’s first required enrollment.

## Recover after losing every sign-in method

Open your reset-mail link and choose **Lost your
sign-in method?** Select a currently paired box from your business. A local
administrator approves or refuses the exact request in that box’s Cloud services
screen. Check the approval, set a new password and enroll a new app or passkey.
The original link’s 30-minute deadline includes finding the administrator.

After you enrol again, you can use every business where you still have a
membership, with the permissions that membership gives you. If an earlier
recovery limited you to one business, completing a new recovery with the
email link and box approval lifts that limit.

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
Choose **See the offer** if you are already signed in, or **Sign in** if you have an
account. If you need an account, choose **Create an account** and verify the
email address the invitation was sent to.
Set your password and sign in. Creating an account attaches live offers sent
to your verified address. If you need to enroll an app or passkey, open **Account settings**
from the person button. Add it under **Sign-in**, close the window and choose **Accept**.
If another business in your account already uses that tax ID in the same country,
[the offer stays pending](../packages/registration/test/owner-transfer.test.ts).
When you accept, Cloud clears each venue’s email address and email domain
and removes the payment method and the choice of paid plan. Confirm the transfer,
then verify your identity if asked.

If the transfer is cancelled or expires, ask the sender for a new offer and
accept it from your existing account. You can also register a business you
own from **Business**. Resetting your password cancels pending offers.

The focused local PostgreSQL and browser checks are:

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test test/owner-transfer.test.ts
node scripts/test-postgres.mjs exec pnpm --dir apps/portal exec node --test test/owner-transfer-browser.test.ts
```
