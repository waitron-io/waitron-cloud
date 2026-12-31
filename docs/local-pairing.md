# Connect your local test venue to Cloud

You can connect a Waitron venue through its Cloud services screen in Settings and
Cloud's `/connect` page. You need a local manager login with `system.manage` and a
Cloud account permitted to register venues for the chosen business. Enrol a passkey
or authenticator app in your Cloud account before connecting a box.

1. In Waitron, choose **Connect to Cloud**, then **Open Cloud**.
2. Sign in to Cloud. It checks the code from the link and shows the venue. If
   Cloud asks for a code, enter the eight-digit code shown in Waitron.
   Check **Venue name** when the box sends one. Check **Venue ID** to see
   **New venue** or the venue's ID in Cloud. Choose the business that owns
   the venue. If two businesses have the same name and country, Cloud
   numbers them. Then choose **Approve this venue**. If you’re replacing a box,
   check which box will lose its connection and choose **Replace the box**.
   If Cloud asks you to verify your identity, approval continues as soon as
   you finish the check. Closing the window cancels that attempt.
   One verification covers sensitive actions in that session for ten minutes.
   The approved page repeats the venue and the business, and links back to your Cloud
   account. A test venue is marked **Preparation** or **Test venue** on both pages.
3. Return to Waitron and choose **Check connection**. Check the organisation and
   legal business, then choose **Connect this venue**. If you leave the Cloud page
   open, it checks for confirmation and shows when the venue connects.

Approval in Cloud waits for your final confirmation in Waitron. Signing out or
changing your password or security methods withdraws that pending authority at
local confirmation. Keep
the same account’s permission and an enrolled method; the browser’s idle timeout and the
ten-minute verification window do not cancel an already authorised local confirmation. Once connected, the box can retry its
completed reply independently of the old browser session. Connecting registers
the installation; remote access and backups still show **Off**. You can
retry a failed check or confirmation. If Cloud reports the request unavailable,
choose **Start again** in Waitron to obtain another code. This keeps the installation
key and replaces the unavailable request.

Upgrade your box to a Waitron build that supports pairing version 3 before you
pair it with this Cloud. If you started pairing before the version switch, start
again from the updated box.

In Cloud, open **Venue**, or **Venues** if you have several, to see the name your box sent when it paired. When
Cloud has no name, it shows **Venue** and a short identifier. Open **More**, then
**Venue details** for connection times, service health and backup status.
To add a venue, start in Cloud services on that venue's Waitron box.

## Connect an installed test box with Cloud sign-in

Use a Waitron box set up through **Prepare**, with `WAITRON_CLOUD_ORIGIN` and an
HTTPS `WAITRON_MANAGEMENT_ORIGIN` set. Open its dashboard at that management address.

The box makes its key at the first sign-in attempt. Open **Cloud services** and
choose **Sign in to Waitron Cloud**. Until Cloud has the key, this fails with
"Waitron could not reach Cloud or verify its reply." The box keeps the key. Copy
only `publicKey` from `cloud/connection.json` in the box's state folder, because
the file also holds the private key.

On a test Cloud using venue service levels, configure the account service with
`CLOUD_SETUP_PAIRING_PUBLIC_KEY` for that key and
`CLOUD_SETUP_PAIRING_REDIRECT_URI` for the box's exact HTTPS
`/cloud/pairing/callback` URL. For the Amazon test configuration, set both
values in the deployment environment for the account service. Remove both
values when the check is finished.

Start sign-in again in the same tab, or wait until the first request ends, an hour
after it started, before using another.
The page asks for your email address. Choose **Continue** and enter the code from the email.
Without an account, choose a password, then add a passkey or authenticator app. With one, sign in
with your passkey or password. Saving your first
passkey returns you to Waitron. With an app, save the recovery codes and choose the button
under them. You do not sign in again. If the account has a passkey that you cannot use here,
choose **Use your password**. Cloud then asks for the app's code or a recovery code if the account
has an app. Without an app it asks for the emailed code, unless you already entered it, and then for a recovery code if any is
unused. The request lasts one hour. When it
ends, the page returns to the box by itself, or after you confirm that you saved your
recovery codes if they are on screen. Then start again from Waitron.
The same tab returns to your box and Cloud files the saved venue under the
matching business. Cloud ignores spaces and hyphens when it compares tax
numbers and keeps the number as entered. For a new account, Cloud prepares an
empty business in a new organisation, then names them and saves the tax number
when you save the venue. A sole existing business with no tax number or venue
can also qualify for setup services. If you registered your business on **Business**
first, enter the setup details manually. Choose **Cancel and return to
Waitron** to leave sign-in and try again from the box.

For **Connect** on an installed box, if you have no eligible business
and see **Add business**, choose it to open the registration window. After
you save the business, start **Connect** again on your box.

## Run the local integration proof

Build the Cloud portal and the dashboard in your Waitron checkout first. Use a Waitron checkout containing the installation lifecycle adapter and
`apps/server/scripts/cloud-integration-fixture.ts`. From this Cloud checkout:

```sh
pnpm portal:build
pnpm --dir "$WAITRON_CHECKOUT" --filter @waitron/dashboard build
WAITRON_CHECKOUT="$WAITRON_CHECKOUT" node scripts/test-postgres.mjs exec node scripts/test-waitron-pairing.mjs
```

Set `WAITRON_CHECKOUT` to an absolute checkout path. The runner starts disposable
PostgreSQL and Mailpit containers, two real Waitron server processes with separate
SQLite directories, and Chromium. It provisions test venues in demo mode; it does
not create invoices, configure payment providers or submit fiscal records. It removes
its own processes, containers and temporary directories when the run finishes.

The proof connects both venues through the browser screens using real local and
Cloud sessions. Both Cloud screens show **Cloud Test Venue** from the Waitron fixture.
It restarts a venue before local confirmation, discards a committed
completion reply and recovers the result, and refuses a proof that mixes one
installation's key with the other's request. It then discards renewal and revocation
responses after Cloud commits and restarts the actual Waitron processes. Their
background workers recover both operations. Independent configurations and synthetic
adapter observations remain scoped to each venue; revoking one leaves the other
connected. The observations test reporting, not a working tunnel or backup.
It prints both source revisions and
whether the Waitron tree contains uncommitted changes. Set `PAIRING_RECEIPT` to save
that output as JSON. Each repository's CI remains independent of a sibling checkout.

## Prove translation survives interruptions

Use Node 26 or later, local Docker and installed Playwright Chromium. Build the
Cloud portal and a clean Waitron checkout with dependencies installed in both.
Set `WAITRON_CHECKOUT` to the absolute path of that checkout. Run these commands
by hand from Cloud. The proof refuses uncommitted Waitron changes and a dashboard
bundle missing the translation-notice markers.

```sh
pnpm portal:build
pnpm --dir "$WAITRON_CHECKOUT" --filter @waitron/dashboard build
WAITRON_CHECKOUT="$WAITRON_CHECKOUT" node scripts/test-postgres.mjs exec node scripts/test-waitron-translation.mjs
```

This runs five independent cases with fresh synthetic venues: a lost page reply,
restart with SIGTERM, restart with SIGKILL, a lost release reply and expiry between
pages. Cloud uses its real worker with a local fake provider. No provider key or
customer menu is needed. A 512-byte fixture budget forces three one-item pages;
the production page budget remains 16 MiB and Waitron's page timeout remains 120 seconds.

Each release waits for a read-only SQLite check of the complete stored result.
Restart checks inspect the saved first-page cursor and the next process's actual
request. Expiry checks keep that first suggestion and read the real dashboard bell
before opening suggestions, because opening the finished run clears its notice.

The command prints JSON with both revisions, ordered request cursors, process
generations, counts, deletion and cleanup evidence. Set `TRANSLATION_RECEIPT` to
save it to a JSON file; response bodies are represented by hashes. To investigate
one case, add `--case lost-page`, `restart-term`, `restart-kill`, `lost-release` or
`expiry`. `--case baseline` runs the healthy three-page walk. A failed case exits
nonzero. Every case stops its recorded children, closes Cloud and removes its own
temporary venue. The surrounding runner removes its PostgreSQL and Mailpit containers.

This proves the named interruptions with synthetic input. Provider quality,
bounded decoded reads, commercial decisions and production deployment remain
separate [release gates](waitron-integration-contract.md#translate-all-version-1).

## Configure a development server

Set `WAITRON_CLOUD_ORIGIN` on Waitron to the Cloud portal's exact origin, without a
trailing slash. HTTPS is required; `WAITRON_ENV=dev` also permits HTTP on loopback.
The browser cannot supply a Cloud destination or venue identifier. A new box requests
an empty venue id. Cloud allocates its id when both approvals complete, and Waitron
records that same id in its venue database. Preproduction/development maps to Cloud's
test installation environment.

The node keeps `cloud/connection.json` in its protected state directory, separate
from the venue database. Run one server process per node state directory. The file
contains the installation's private key; keep it out of customer exports and managed
replacement restores. Current Waitron recovery capture selects its own named secret
and configuration files. A replacement needs a fresh Cloud identity.

The Cloud API needs `CLOUD_INSTALLATION_ISSUER_KEY` to issue access leases; see the
[API guide](../packages/account-http/README.md#installation-access-and-status). The
local fixture generates its own test issuer. Waitron refreshes access once a minute
and renews with ten minutes left. The screen separates configuration from observed
health, and shows the last contact and expiry.

Choose **Stop Cloud access** in Waitron to retire the installation's connection.
As an owner, you can also open the venue in Cloud and choose **More**, then **Remove**
with the venue's name. On the page that opens, press the button with the same name.
Check the name in the window before you choose **Remove**, which stays off while the
window reads your venues again. This stops the Cloud
connection. It also hides the venue, even if you already stopped the connection.
If Cloud cannot take the menu down, you can retry removal from the same page.

Local trading continues and Cloud keeps your saved backups. You can still
select a removed venue in Recovery. The venue disappears from **Billing**
when you remove it. Any charges continue and a Connected trial keeps its
original end date. The window mentions charges only for a venue that is paid for, or will
be when its trial ends. **Remove** reads your venues once more first. If the charges have
changed, or your venues cannot be read, nothing is removed: check the window and choose
**Remove** again. If you lose the removal reply, the window checks the venue list
once. If the venue is still there, you can retry. Replacement recovery issues a
fresh installation identity.

Before public deployment, complete ingress controls and
operation/pairing audit retention work in the backlog. This local proof does not establish an
AWS deployment or a working remote-access/backup service.

Pairing accepts only version 3. Each retry signs the id its request started with, so
an empty request stays empty even after its reply contains the allocated Cloud id.
An unknown or foreign supplied id is refused before approval. A different installation
key cannot take over an existing venue through pairing.

Migration 064 discarded old pairing and connection requests and preserved venues,
installations, keys and backups. Start again for a fresh code when you switch to
a Waitron build that uses the version 3 proof. Configure the separately held
[pairing-code key](pairing-code-keys.md) before starting account workers. The
stored code verifier keeps its version-1 domain.

If the completion reply is lost before Waitron saves its allocated venue id, retry
the original request. A fresh empty-id request with the same key is refused; once
history cleanup deletes the original request, that retry is unavailable. If you
already have the Cloud venue id, the same key can quote it in a new request.
