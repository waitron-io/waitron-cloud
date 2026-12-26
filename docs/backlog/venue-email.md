# Venue email: who sends it, and as which address

**Paid venue email is open.** The owner approved the
[paid venue email design](../superpowers/specs/2026-11-23-venue-email-paid-design.md)
on 23 November 2026, for release soon after go-live. The
[relay contract](../transactional-email-relay-contract.md#choose-staff-email-in-test-setup)
tracks the free test pilot.

## What the owner decided (2026-11-21)

**A venue's own mail server always wins.** When the venue has saved one, the box sends every
email straight to it, whatever the venue's plan, and Cloud is not in the path. Cloud sends only
for a venue with no mail server:

- **Free (level 1).** Cloud covers staff invitations, password resets, PIN recovery and
  email-change codes. Its notices cover old-address warnings, security changes (including
  a manager replacing a PIN), role changes, box alerts and certificate reminders. The
  [free relay pilot](free-services.md) covers that scope. Staff working-hours
  questions, clock-in and clock-out reminders, invoices and reports need your own mail
  server. In this pilot you also need your own mail server for unusable-clock and
  full-disk emails.
- **Paid (level 2).** Cloud sends every email the box sends. The venue chooses the sender:
  1. **Their own domain**, such as `facturas@barpepe.es`, once they have added DNS records that
     let Cloud send as it. The owner expects most venues to have their own domain, so this is
     the main choice.
  2. **A Waitron address**, with the venue's name as the sender's name and replies going to the
     venue's own mailbox. This is the fallback for a venue with no domain, or one whose records
     are not yet in place.

Waitron's box does the opposite today for account emails: a paired test Cloud that is switched
on takes them ahead of a saved mail server. Waitron's backlog records that the order flips.

**Bounces belong to the venue.** The venue decides what to do about an address that bounced.
Cloud still has to keep its own list of blocked addresses and tell the venue, because Amazon
judges Cloud's sending account by every bounce (see *Abuse limits* below).

## One permission for every email of a live restaurant (D779)

The owner said on 25 December 2026: "a site should either use their own mail server or our mail
server, and it can be used for any emails that are being sent out". For a live restaurant this
replaces the free and paid levels above. Its own mail server still comes first.

**Built, and checked by package tests with local inboxes only.** The restaurant's owner agrees once.
Cloud then accepts, records and sends every kind of email its box asks for, without a price plan.
Emails can link to the box's own remote address. An owner who has to sign in first arrives at the
agreement afterwards. The box's link to it counts for 15 minutes and for one agreement.
[Relay contract](../transactional-email-relay-contract.md#enable-staff-email-after-setup).

**Everything stays off.** A production Cloud does not start the sending service or show the agreement,
and Test Cloud's plan mode refuses live restaurants. Nothing opens before pull request 2 lands and the
owner switches it on.

- **Pull request 2:** the production switch, the sender's name and reply address, the pause after
  returned mail, the "Couldn't deliver" list, ceilings and cleanup. Its command to stop one
  restaurant must exist before anything is switched on, because a live permission has no end date.
  Open pausing and resuming together: today a paused live box could not resume (`401 invalid_proof`).
  The ceilings must allow for the two request limits already in place, 30 email calls a minute for
  each box and 60 for each internet address. The same pull request lets practice restaurants on
  production Cloud send every email by the live rule.
- **Pull request 3:** the agreement given while a restaurant goes live, including for a replacement box.
- **Waitron:** the box still refuses Cloud email when it is live. It must state its address, read
  `remoteLinks`, and treat `enabled: false` and `grant: null` as off.

## Set up the sending domain

In the Connected and Hosted test setup, open **Remote access** for your venue.
Set `CLOUD_VENUE_MAIL_DNS_SUFFIX` to a test DNS suffix in the account server to
enable **Your domain**. You can save your sending address and copy each DNS
value or download the same email and remote-access records as a PDF to forward.
**Refresh status** checks whether the aliases point to the requested names.
Replies go to your sending address unless you save a separate reply address.
Save an empty reply address to go back to
your sending address and keep your DNS setup. Choose **Use standard sender**
to clear both addresses.
If domain setup is disabled, **Replies go to** still shows the active address
so you can change or clear it. An accepted ownership transfer clears both
settings in the transferred business.

Gmail and Mailgun verified the 27 November Stockholm sandbox message using
an alias in the venue's DNS zone and a signing key in Waitron's zone.
Gmail reported no DMARC record and put the message in spam. The trial sender,
both trial records and the temporary permissions were removed.

After you save an allowed address and publish its exact alias, the opt-in test
email worker can set up and verify signing. The worker checks at startup and
waits one minute between passes. It also checks existing signing records so it
can retire a setup after you change or clear the saved address. A replacement
can be set up on a later pass.

For local proof, run the owner-save rehearsal and the signing tests against a
throwaway database. They use fake providers.

```sh
node scripts/test-postgres.mjs exec node --test deploy/test-cloud/free-services-relay.test.mjs
node scripts/test-postgres.mjs exec pnpm --dir packages/remote-access exec node --test test/venue-mail-signing.test.ts
```

The worker's opt-in is `CLOUD_TEST_VENUE_MAIL_SIGNING=1` in the nonproduction
email runtime with test venue levels. It uses the `CLOUD_VENUE_MAIL_*` settings
in `.env.example`, including the signing account, and the account server's DNS
suffix. The stock Test Cloud Compose file omits these email-worker settings.
The local rehearsal passes them directly to the worker with fake providers.
Get separate approval before enabling it with real providers.

Clear the sending address or move it to another domain to retire the old
signing setup. If your venue downgrades or loses its last paired installation,
the worker keeps the saved signing records and requires a fresh check before the
venue sender can return.

The operator command
`pnpm --dir packages/remote-access venue-mail:signing <venue-id>` contacts the
configured SES and Route 53 services. Get separate approval before running it
with the `CLOUD_VENUE_MAIL_*` settings in `.env.example`. Before you verify a
saved sender, use the test capture worker’s `CLOUD_EMAIL_ACTIVE_KEY_ID` and
`CLOUD_EMAIL_KEYS` so it can open queued notices. Rerun after the alias points
at the hosted key, or after a sender reset or an accepted transfer. After
migration 090, rerun for any sender you verified on the previous schema.
The one-venue command can retire signing when the venue is ineligible.

A `held` result keeps the claim. Check the configured provider scope, the saved
SES identity tag and the exact DNS TXT record before retrying. If you changed
the scope or removed the domain from the test list, restore the original
settings to retire that identity. If an interrupted run leaves both provider
records absent, the command keeps the claim while you investigate the
interrupted operation. Disable the signing pass and wait for the email worker
to exit before running the command in the same scope. The portal tick checks
the alias. [Operator steps](../test-cloud-service-controls.md#investigate-held-venue-email-signing-cleanup)

In **Remote access**, the signing status and the usual From explain what new
staff mail will use in the test inbox. **Refresh status** checks the DNS alias
and reads the signing worker's latest result. **Signing not started** means the
saved address has no matching signing record. If it persists after the alias
is verified, ask the test Cloud operator to check whether the domain is
already set up for signing elsewhere.

If setup is held before it saves a signing record, check for an existing SES
identity for the sending domain and a TXT record at the DNS alias target.
The worker leaves those existing provider records in place.

When signing fails, **Use
standard sender** clears the saved sender and any custom reply address. Save
the sender again, publish its new DNS alias and add your custom reply address
again. If you use the operator command, run it after clearing the sender and
wait for `retired` before saving again.
The test Cloud email worker delivers to Mailpit from the venue’s From after
signing is verified. When a later check confirms loss, staff mail
returns to the Waitron sender and the same worker delivers an owner notice.
To refresh existing signing records for the offline SES path, run the same signing
command with `--watch` in place of a venue ID. Set `CLOUD_VENUE_MAIL_SES_ACCOUNT_ID`
to the signing account and keep the existing mail keys. The watch checks saved
signing records at startup and every 15 minutes without changing provider records.
The deployed Stockholm trial pins one venue identity. The offline shared relay
test supplies a binding without that pin and delivers mail from two venues to
Mailpit. It checks each From and Reply-To and each saved attempt's sender identity.
The shared relay uses the Waitron address if the saved identity names another
domain or falls outside the configured SES account or region.
An inconclusive check keeps the previous result. After an hour without verification,
the SES relay selects the Waitron sender. A permanent rejection at the SMTP
recipient step ends with `recipient_refused` if the reply identifies a problem
with the address. Other permanent SMTP refusals on a venue sender queue a retry
using Waitron if the message can still be sent after backoff.
Feedback must match the identity saved for the attempt. A mismatched identity
for a known attempt is reported as a conflict and the feedback remains unacknowledged.
Live shared delivery still needs deployment wiring and provider qualification.
In the local rehearsal, an operator replaces a signing key without changing the
venue’s DNS alias. Staff mail continues from the Waitron address with the venue’s
name and Reply-To. The next successful signing check restores the venue’s address.
Live rotation still needs provider qualification.
[Rotation steps](../test-cloud-service-controls.md#rotate-a-venue-email-signing-key).
See the [approved design](../superpowers/specs/2026-11-23-venue-email-paid-design.md#approaches-for-the-domain-step-owner-chose-2).

## Abuse limits

Every venue sends through one Amazon SES account. Amazon places an account under review at a
5% bounce rate or a 0.1% complaint rate, and may pause it at 10% or 0.5%
([SES enforcement FAQ](https://docs.aws.amazon.com/ses/latest/dg/faqs-enforcement.html)). A
pause stops every venue's mail, so one venue must not be able to cause it.

- **Fixed content.** Every message comes from a Cloud template
  ([decision of 2026-11-08](../backlog.md#decisions-and-deliberate-limits)) and is set off by a
  real event. A venue cannot write a free-form message to a list. This removes most of the risk;
  a newsletter feature would change the picture completely.
- **Proof of domain.** A venue sends as its own domain only after its records check out.
- **Per-venue limits** well above what a real restaurant sends.
- **A per-venue pause.** Track each venue's bounce and complaint rates and stop that venue
  alone before it harms the shared account. SES has a
  [tenants feature](https://docs.aws.amazon.com/ses/latest/dg/tenants.html) for this; **not
  checked** whether it fits.
- **The free level** shares one per-account allowance across account email and staff
  notices. See [free services](free-services.md).

## Remaining paid delivery checks

- Add Catalan (`ca-ES`), Valencian (`ca-ES-valencia`), Galician (`gl-ES`) and Basque (`eu-ES`)
  to invoice emails. For invoices, Cloud accepts English and Spanish codes (`relayBody` in
  `packages/registration/src/relay-payload.ts`).
  Accept each new code and translate the subject, heading, duplicate label, privacy notice
  and “View order” label (`invoiceCopy` in `packages/registration/src/relay-paid-templates.ts`),
  then have `relayInvoice` choose it and translate its “Total” label. Once each template is ready,
  have the Waitron box request the invoice’s own language instead of Spanish. Check that the
  guest receives the translated email with the original PDF.

- Use the pinned test venue, box and sender to check a direct invitation to the
  approved inbox and read the feedback. The first forwarded invitation kept
  the venue signature and reached spam. [Stockholm trial](../superpowers/plans/2026-11-28-paid-venue-email-stockholm-trial.md).
- Verify the paid grant and sender on the paired Waitron box and repeat the
  daily-summary check on Amazon Test Cloud at 96 MiB. Open the captured link
  from an A2004 box while signed out, signed in without `report.view`, and
  signed in with it. The paired invoice already passed at 96 MiB in a separate
  run. [Report and invoice checks](../transactional-email-relay-contract.md#upgrade-and-check-paid-mail) ·
  [Invoice result](https://github.com/waitron-io/waitron-cloud/pull/1582).
- Qualify live shared sending and signing-key rotation, feedback that pauses a
  venue, and retry after lifting a hard bounce. Waitron still needs its pause
  controls. Configure owner and operator notice delivery and turn on the paid mail
  cleanup option in the country render. [Pause policy](../transactional-email-relay-contract.md#handle-a-paid-venue-pause) ·
  [Retry check](../transactional-email-relay-contract.md#retry-a-typed-address-in-the-offline-paid-test) ·
  [Cleanup](../history-cleanup.md#paid-venue-mail).
- Complete the processor terms. [Cloud build plan](../superpowers/plans/2026-11-25-paid-venue-email-cloud.md).

## Still to decide

- **Data protection.** For a live restaurant, or a practice one at level 2, Cloud handles the venue's customers' email addresses,
  invoice PDFs, order numbers and private order links, so Cloud becomes a data processor for them. The free relay carries staff account email and notices.
- **The box's half.** Without a mail server, a paid venue's box hands every email to Cloud.
  Waitron's backlog has the entry, next to its A987 entry.
- **What an email costs Cloud.** No price plan covers a live restaurant's email.

## Outside facts this relies on

| Claim | Source |
| --- | --- |
| Microsoft switches off password sign-in for SMTP by default at the end of December 2026 and will name a final removal date in the second half of 2027. This affects any venue on Microsoft 365 that saves its own mail server, since that server then sends everything. | [Office 365 for IT Pros, 2026-01-29](https://office365itpros.com/2026/01/29/smtp-auth-basic-retirement/), summarising Microsoft's updated timeline; not read at Microsoft's own page |
| Google Workspace still accepts app passwords for SMTP, which need two-step sign-in and can be switched off by an administrator. | Third-party guides only; check Google's own pages before relying on it |
| SES review and pause thresholds, as above. | [SES enforcement FAQ](https://docs.aws.amazon.com/ses/latest/dg/faqs-enforcement.html) |

## Paired and live delivery checks

Check live Amazon delivery with PDFs up to 1 MiB and open them in mail apps.
The relay reports permanent recipient refusal in message status. Verify the
protected report download and repeat the paired delivery checks. With Waitron A2010,
check that staff can use the emailed invitation digits to choose a first PIN on a
paired till or set a password on the Dashboard. Check the time zone on each code’s expiry time.
Check that the digits from the two recovery emails work in **Forgot PIN?** on the till and in the **Password** field on the Dashboard sign-in screen.
Qualify live invitation delivery, feedback, retry, shared signing and key rotation. Production mail still needs notice
delivery, processor terms and the
[paid mail cleanup option enabled in the country render](../history-cleanup.md#paid-venue-mail).
Cloud can send a collection order’s receipt with its link, and its “order ready” email. Local Mailpit tests cover both; check them with a paired Waitron box on Test Cloud.
The production mail limits are undecided; “order ready” emails share the hourly limit per recipient and the queue’s size with receipts, and for practice restaurants the monthly allowance and the bounce pause, so they can stop receipts too.
