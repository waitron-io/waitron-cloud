# Cloud portal: one short page per job

> 28 December 2026. Drawn and corrected with the owner over seven rounds of drawings.
> **The owner approved this document on 28 December 2026 at 18:06, in chat.** Asked "Do you approve the
> design, or what should change?", they answered "y".

## Why

A review of the portal on 28 December scored it 19 out of 40. The owner's own words: "one of my hates of
the cloud screens is the very long pages and the terrible jump to 'verify yourself' somewhere on this
long page". The Account page is about 2,900 pixels tall on a phone, and it is the first thing you see
after signing in. A venue with failed backups still reads "Box connected" in the list.

You open Cloud for one of three reasons: is my venue all right, get a backup, or change something about
my account or business. Each should be one short page.

## What we want

1. The first page answers "is my venue all right?"
2. Every page fits about one phone screen (390 × 844) with ordinary data.
3. A protected action asks for your code in the window you are already in, then finishes.
4. Trouble shows in the list and on the venue, with one next step.
5. Cloud looks and behaves like the Waitron Dashboard.

**Not in this work:** transferring one venue or one business, billing pages, usage figures, hosted venues,
device names in the list of sessions, and rewording the menu translation consent or the plans. The
[later section](#later) says what the layout leaves room for.

The drawings also show later work: one-venue transfers, two domain records and staff names. Where the
drawings and this document differ, this document wins.

**It has failed if** a page needs a paragraph to explain itself, if a function disappears without this
document saying so, or if an action can be done with fewer checks than today.

## Rules the owner set

- Say **venue** («local»), never "restaurant".
  Exception (1 January 2027, D848). The menu translation paragraph says “your restaurant” («tu restaurante»).
- A venue belongs to a business. An account can have several of each. Most have one of each, so one of
  each must feel simple.
- On a venue, the order is always: connection, remote access, live backup, backups.
- **"Live backup"** («Copia en directo») is the name everywhere, in Cloud and in Waitron. It replaces
  "Continuous copy" («Copia continua»).
- **The Dashboard controls the venue. Cloud holds billing, businesses, transfers and the venue's
  addresses.** Menus and online ordering are switched on, off or paused in the Dashboard. Addresses and
  the domain for the venue's email stay in Cloud, because they belong to the venue, move with it, and
  only the business owner may change them.
- One name gives a venue two addresses: `cafe-sol.es.waitron.io` for guests and
  `staff.cafe-sol.es.waitron.io` for staff. `/staff` on the guest address leads to the staff one.
- Backups can be selected and deleted on the backups page, with the pale line at the top and not the old
  black bar.
- Transferring one venue or one business comes later.
- Account settings match the Dashboard's. "Add passkey" sits beside its heading, not under the list.

## Approaches

**How a venue page looks.** (A) One quiet list of four rows. (B) A card for each service with its own
details and buttons. B shows more at once but grows long and gives four things equal weight.
**The owner picked A.**

**Where account settings go.** (A) Two short pages, one for the account and one for the business.
(B) One page split by headings. (C) A window opened from the person button, as in the Dashboard, plus a
Business page. The owner first picked A, then asked for it to match the Dashboard. **C is the result.**

**How to build it.** (A) Restyle the existing pages where they are. Cheap, but the long Account page and
the separate identity section stay. (B) Replace the whole portal in one pull request. One large change
to the code that guards backups and sign-in. (C) Move one job at a time to its new page, each pull
request complete on its own. **Going with C** (Claude's choice): some pages look new before others for a few days, and each
change stays small enough to review properly.

## The pages

Menu: **Venue** (or **Venues**), **Business** (or **Businesses**), **Activity history**. Remote access
and Account leave the menu. The person button opens a small menu with your email address, Account
settings, the page language (as today) and Sign out.

| Address | What it shows |
| --- | --- |
| `/account` | Your only venue, or the list of venues, or the three steps for a new account |
| `/account/venues` | The list |
| `/account/venues/<venue>` | One venue |
| `…/remote-access`, `…/backups`, `…/email` | New pages under a venue |
| `…/details`, `…/translation`, `…/reports`, `…/requests`, `…/diagnostics`, `…/remove` | As today, reached from More |
| `/account/business`, `/account/business/<business>` | Your business, or the list, then one business |
| `/account/settings`, `/account/settings/alerts` | The account window, over the first page |
| `/account/staff-history` | Activity history, as today |
| `/account/billing` | As today, only for accounts that can already see it |

Old addresses must keep working, because Waitron and sent emails use them:

- `/account` stays the exact address Waitron compares and opens.
- `/account#change=…` from the email-change message opens the account window and finishes there. It still works
  only in the session that asked for the change.
- `/account/remote-access/<venue>` leads to the venue's new page and keeps `#public-address`, which
  Waitron's reminder will use (#1835).
- `/account/remote-access` leads to `/account`. `/receive-business` keeps working.
- Opened while signed out, a page in the table above returns to itself after sign-in. Only these known
  addresses are accepted; anything else goes to `/account`.
- The server must serve each new address (`packages/account-http/src/portal.ts:55-59`).
- Every link in the portal that points at `/account` for a missing security step opens the account
  window; those for a missing business open the Business page.

### Venues

With several venues, each row has the name and one line: its worst problem with an amber dot, or
"No problems". Worst first, then by name. With several businesses, venues sit under a heading for each
business, and the business chooser goes away.

The worst problem is the first of these that is true:

1. Cloud access stopped
2. Guest menu blocked by Waitron
3. Not connected since …, or not connected yet
4. Remote access not working
5. Live backup not working
6. Connected, but its status is out of date (the box's Cloud access was not renewed)
7. The latest backup failed its check, or the last verified backup is too old
8. No backups, whether or not the venue has a plan

"Too old" is the portal's present rule: two days, or eight where backups are weekly (`backupOverdue` in
`apps/portal/src/alert-screen.ts`). "Not connected" keeps its present limit of five minutes. Do not add new ones.

### One venue

One card, four rows: **Connection**, **Remote access ›**, **Live backup**, **Backups ›**. Each has a muted label
and a bold value, such as "Up to 16:24" or "Today 05:10". An amber dot marks a problem. A service that is
off says "Off" without a dot, but having no backups at all always has one. A preparation venue keeps its
"Preparation" label beside its name. No value may claim more than the server knows: an unknown time reads "Not
known".

When something is wrong, one card above the rows says what to do. It covers the worst problem only:

| Problem | Next step |
| --- | --- |
| Not connected | "Check the box is switched on and has internet." Then "Selling doesn't need Cloud." |
| Not connected yet | "Finish connecting in the Dashboard, in Cloud services." |
| Access stopped | "This venue no longer uses Cloud." |
| Guest menu blocked | Opens the block notice on Remote access |
| Remote access not working | Opens Remote access, which gives the reason |
| Live backup not working | "Check Backups in the Dashboard." |
| Status out of date | "Cloud can't see this venue's current status." |
| Backup failed or too old | "Check Backups in the Dashboard." and the time of the last verified one |
| No backups, with a plan | "Set up backups in the Dashboard." |
| No backups, no plan | "Remote access and backups come with the Connected plan." |

- Every card except the last has a **Contact Waitron** link, to the contact form in the footer, where that
  form is served.
- The price and "Start free trial" appear only for accounts that can start a trial today.
- "Selling doesn't need Cloud" is true for a venue with its own box. It must not be shown for a hosted
  venue. None exists today; whoever adds them must send that fact to the portal.

**More** opens the rest, in this order: Venue details, Venue email, Menu translation, Sent reports,
Feature requests (only where shown today), Diagnostics, Remove [venue name].

Venue details loses "Cloud access expires": the box renews it, and it reads like a cancellation.

### Remote access

- The state in one line under the title. If it is not working, the reason and what to do. The times of the
  last attempts go.
- **Guests** and **Staff**, each with its address as a link and a Copy button. The Staff row stays
  hidden until the staff address work below, except on test venues where the server still lets you change it.
  There it keeps its own-domain choice and the folded help for using it on the local network.
- **Choose name** and **Use your own domain**, each in a window. The name follows the approved
  [public address design](2026-12-27-d800-venue-name.md) and #1835: it says you cannot change it later, and
  the code is asked in the same window.
- **Older addresses**, folded, once a chosen name or own domain is in use. They keep working.
- Your own domain: the window shows the records to add, each with Copy. Today that is one record, for
  guests. If a record has moved, the page says so with **Check again**.
  **Stop using [domain]** returns to the Waitron address.
- A block by Waitron shows its full notice here, as today.
- "Stop sharing" the menu goes, because the Dashboard does it. If a venue's menu is already stopped from
  Cloud, the page says so and offers **Share again** until it is used.

### Backups

- The newest seven, or as far as the newest verified one, then Show more. Each has its time, whether it was
  checked, and Download. "Pending" becomes "Checking" and "Verified" becomes "Checked".
- A failed backup says "Failed its check". It keeps Download, because it may be the only copy you have, but
  the window first says it may not restore (finding F16).
- After a download, the row still names the key you need to open it.
- **Select** turns on the pale line with Select all and Delete, exactly as built in #1833. It
  stays hidden wherever deletion is switched off, including every real venue today.
- Preparation backups stay in their folded group at the bottom.
- Notices about when the service ends and the last day to download go at the top. Database and manifest
  downloads stay on their row for the backups that offer them.
- The seven rows move here from the venue page. This changes where #1812 and #1833 put them, not
  how they work.

### Business

> 31 December 2026. [D846](../plans/2026-12-31-d846-one-business.md) supersedes
> the group choices below. **Add business** asks for no group. **Transfer business**
> covers only the business you opened and its venues.

- Tax number, then its venues, each a link. With one business the menu opens it directly.
- The "organisation" name disappears from every screen, with its rename button. Stored names stay.
- **Add business** opens a window with legal name and NIF. Spain is shown as text, because it is the only
  country accepted. If the new business could join more than one existing group, the window asks which,
  naming each by its businesses.
- **Transfer business.** Today a handover moves every business in the group, not one. Until that
  changes, the button reads "Transfer business" when the group holds one business and "Transfer all
  businesses" when it holds more. The window lists every business and venue that goes, names the
  recipient, says you lose access, and asks for the code. Enter does not send it. It also says that each
  venue's email address and domain settings are cleared, because accepting does that today
  (`packages/registration/src/owner-transfer.ts:90`).
- An offer you sent shows here with its deadline and Cancel transfer. An offer to you shows at the top of the
  first page with Accept and Refuse, both in windows that ask for the code.
- Accepted, refused, cancelled and expired offers go in a folded **Past transfers**.

### Account settings

A window with two tabs, laid out like the Dashboard's:

- **Sign-in:** Email, Password, Passkeys (with Add passkey beside it, then each passkey with Remove),
  Authenticator app, Recovery codes left, Signed-in devices. Each row has one button, which opens its own
  step. The authenticator's step offers Replace and Remove; Remove asks first.
- **Email alerts:** on or off, and the language.

"Forgot your password?" moves into the password step. The window is a full screen on a phone.

An account that must add a passkey or authenticator before doing anything keeps its present full page.

### New account

Three steps: at the venue open the Dashboard, open Cloud services, press Connect to Cloud. No tax form:
connecting a venue from its box already creates the business
(`packages/registration/src/setup-pairing.ts`, `businessForVenue`). The older `/connect` page still needs a
business first, so its link opens Add business.

### Activity history

Show the venue's name instead of "Unknown venue", which stays only for a venue that is really missing.
Show "You", "Another owner", "Waitron" or "The box" instead of part of an identifier. The introduction becomes
"Who did what in your venues, newest first."

## Asking for the code

**Changed 29 December 2026.** The owner made verification a separate step at 14:13 and
specified at 15:44 that “passkey opens at once”. Lane P’s `d812-verify` drawing, with
that change, replaces points 2 and 3 below, the first sentence of point 4 and point 3
of “What we want”. If you close the prompt you can try again or choose **Use a code**
when you have an authenticator or recovery codes.

The separate "Verify it's you" section goes from every page listed here. Every protected action follows
the backup deletion window (`apps/portal/src/backup-delete-window.ts`):

1. The window says what will happen and to what, by name.
2. If you proved who you are in the last ten minutes, it asks nothing more. If you have a passkey, pressing
   the button asks for it, and a code field appears only if that fails. Otherwise the window has one field
   for an app code or a recovery code. An emailed code is offered only where the server accepts it.
3. The button names the action. Pressing it checks the code and then does the action.
4. A wrong code shows on the field and keeps the window open. Other failures show in red above the
   buttons. If the reply is lost, the window reads the real state before saying anything.
5. Closing forgets the code. The keyboard returns to the button that opened the window, or to the result.

**The server decides what needs a code, and nothing here changes that.** This only moves where it is
asked. Actions that need no code today, such as removing a venue, still need none, but
they do ask first.

## What the server must add

- The account's email address in the session reply, for the account window and the person menu.
- For Activity history, whether an account that acted is you or another owner. The identifiers stay out of
  the page.
- For each venue, that it needs a plan. Without one the server sends its services as "not set up", the same
  as switched off (`packages/registration/src/installations.ts:137`).
- For each venue, the result of the newest backup's check. Real venues get no monitoring alerts today
  (`packages/account-http/src/venue-overview.ts:20`), so the list cannot tell "failed" from "still checking".

All four go only to the signed-in owner. No database migration is needed.

## The staff address

A separate change, after #1835 lands. #1835 can land as it is.

- Choosing `cafe-sol` also reserves and creates `staff.cafe-sol.es.waitron.io`. A dot, not a hyphen: a
  63-letter name still fits, and nobody else can claim it because a name cannot contain a dot.
- Cloud's address writer accepts only names without a dot today
  (`packages/remote-access/src/route53-dns.ts`) and must accept exactly `staff.<claimed name>`.
- Staff traffic stays encrypted all the way to the box. Cloud never opens it, which is why staff need their
  own address and not a path.
- `/staff` on a guest address redirects to that venue's staff address, and only where staff access is on.
- Both generated addresses, `v-<venue>` and `staff-v-<venue>`, keep working. That matters for staff:
  a passkey works only on the address where it was made.
- An own domain gets a second record for staff. This brings back what D752 withdrew, and needs the box and the
  gateway to answer at that name.
- If Waitron disables a disputed name, its staff address stops too. The generated ones still work.
- **Waitron must first protect its staff sign-in cookies.** The guest address becomes the parent of the
  staff address, so a guest page could set a cookie the staff address also receives. Browsers refuse this
  for cookies whose names start with `__Host-`. Waitron's staff cookies do not use that today.
- None of this opens until the Dashboard is available outside the venue (A2407). The server must then
  tell the portal that staff can sign in, which shows the Staff row.

Checked by running the name rules only. Not tried on real address records or certificates, which needs
the owner's separate approval.

## Build order

Each lands alone and leaves the portal working. Steps 4 and 5 get their own plans.

The "risky actions" fixes from the review go first, as their own pull request: ask before removing a passkey,
an authenticator or a venue and before a handover; check a password's length before sending it; show errors in
red beside the button; and finish the action after the code. They build the window the later steps reuse.

1. **Trouble and history.** Problem lines in the list, the next-step card, backup words, history names,
   "Live backup" in Cloud.
2. **Venue pages.** `/account` opens on your venue; Backups, Remote access and Venue email become pages of the venue; new
   menu; old addresses redirect. After #1835, which changes the same files.
3. **Account window and Business page.** The code asked in each window; the long Account page goes.
4. **"Live backup" in Waitron.** One change in the Waitron repository to its screens, alerts, guides and
   DESIGN.md, in all six languages. It must be agreed with the lanes now building those screens.
5. **The staff address,** in both repositories.

Tests:

- Each page in English and Spanish, light and dark, at 390 and 1280 wide, with pictures looked at.
- A browser check that these pages stay within one screen at 390 × 844 with ordinary data: one venue,
  Remote access, Business with one venue, the account window. Backups may be longer.
- Every old address in the table above, signed in and signed out.
- Every protected action: right code, wrong code, lost reply, closing half way, and still verified.
- Tests that expect "Unknown venue", the old menu or the separate identity section change on purpose.
  Each pull request lists them under "Changed test checks". No security check changes what it demands.

## Later

- **Transfer one venue or one business,** to another owner or between your own businesses. A venue would
  take its addresses, backups and email domain with it. The server cannot do this today, and moving a venue
  to a business with a different tax number touches invoices, so Waitron's tax rules and the owner come first.
- **Plan and usage** as a fifth row on a venue: plan, next payment, and what is left this month, such as emails.
  The email allowance is shared by the whole account, so it must say so.
- **Billing** on the Business page: address, payment method, next payment, invoices.

## Left to the builder

File layout, how windows share code, loading placeholders, and exact wording within the
short-text rule. Use Waitron's shared parts first. The tabs are not in the shared package: publish them
from Waitron if that is quick, otherwise build them here to look the same.
