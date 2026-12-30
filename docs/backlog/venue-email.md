# Venue email: who sends it, and as which address

Cloud sends for every connected venue that has no mail server of its own
([the rule](../transactional-email-relay-contract.md#a-connected-box-may-send), owner,
26 December 2026). No price plan or approval is involved. The
[design of 23 November](../superpowers/specs/2026-11-23-venue-email-paid-design.md) still
holds for the sending domain, the blocked addresses and the pause.

**Open, in this order (D779):**

- **Deploy Cloud with #1797 before a box runs Waitron with
  [#7557](https://github.com/clintongormley/waitron/pull/7557).** An older Cloud refuses any address from a
  live box, and an unusable one from a practice box. The box's regular check then fails and it drops its Cloud lease,
  the time-limited permission Cloud gives it.
- **Real sending stays off.** Switching it on is the owner's step, after the adviser confirms
  that the Cloud terms cover email to guests. Before that, a worker in mode `existing` must
  use the venue's saved name and reply address; today it does not read them.

## What the owner decided (2026-11-21)

**A venue's own mail server always wins.** When the venue has saved one, the box sends every
email straight to it, whatever the venue's plan, and Cloud is not in the path.

**The venue chooses the sender** for the email Cloud sends:

1. **Their own domain**, such as `facturas@barpepe.es`, once they have added DNS records that
   let Cloud send as it. The owner expects most venues to have their own domain, so this is
   the main choice.
2. **A Waitron address**, with the venue's name as the sender's name and replies going to the
   venue's own mailbox. This is the fallback for a venue with no domain, or one whose records
   are not yet in place.

**Bounces belong to the venue.** The venue decides what to do about an address that bounced.
Cloud still has to keep its own list of blocked addresses and tell the venue, because Amazon
judges Cloud's sending account by every bounce (see *Abuse limits* below).

## Set up the sending domain

The [test Cloud guide](../test-cloud-service-controls.md#set-up-a-venues-sending-domain) covers saving an
address, publishing its records, signing, retiring and the operator command. **Open:** deployment wiring and
provider qualification of shared delivery, and live key rotation. The stock Test Cloud Compose file omits the
signing settings of the email worker. Get separate approval before running signing with real providers. The
27 November Stockholm trial message was signed correctly, reported no DMARC record and reached spam.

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

## Remaining paid delivery checks

- The box asks for each invoice’s language, except Basque, since Waitron
  [#7569](https://github.com/clintongormley/waitron/pull/7569). Check that the guest receives the translated email with the original PDF.
  Add Basque (`eu-ES`) to the shared invoice template and Cloud’s accepted languages
  before switching Basque invoices from Spanish.

- Use the pinned test venue, box and sender to check a direct invitation to the
  approved inbox and read the feedback. The first forwarded invitation kept
  the venue signature and reached spam. [Stockholm trial](../superpowers/plans/2026-11-28-paid-venue-email-stockholm-trial.md).
- Verify the sender on the paired Waitron box and repeat the
  daily-summary check on Amazon Test Cloud at 96 MiB. Open the captured link
  from an A2004 box while signed out, signed in without `report.view`, and
  signed in with it. The paired invoice already passed at 96 MiB in a separate
  run. [Report and invoice checks](../transactional-email-relay-contract.md#upgrade-and-check-paid-mail) ·
  [Invoice result](https://github.com/waitron-io/waitron-cloud/pull/1582).
- Qualify live shared sending and signing-key rotation, feedback that pauses a
  venue, and retry after lifting a hard bounce. Waitron's pause
  controls work for practice boxes only. Configure owner and operator notice delivery and turn on the paid mail
  cleanup option in the country render. [Pause policy](../transactional-email-relay-contract.md#handle-a-paid-venue-pause) ·
  [Retry check](../transactional-email-relay-contract.md#retry-a-typed-address-in-the-offline-paid-test) ·
  [Cleanup](../history-cleanup.md#paid-venue-mail).
- Complete the processor terms. [Cloud build plan](../superpowers/plans/2026-11-25-paid-venue-email-cloud.md).

## Still to decide

- **Data protection.** Cloud handles the venue's customers' email addresses,
  invoice PDFs, order numbers and private order links, so Cloud becomes a data processor for them.
- **What an email costs Cloud**, now that no price plan is needed to send.

## Outside facts this relies on

| Claim | Source |
| --- | --- |
| Microsoft switches off password sign-in for SMTP by default at the end of December 2026 and will name a final removal date in the second half of 2027. This affects any venue on Microsoft 365 that saves its own mail server, since that server then sends everything. | [Office 365 for IT Pros, 2026-01-29](https://office365itpros.com/2026/01/29/smtp-auth-basic-retirement/), summarising Microsoft's updated timeline; not read at Microsoft's own page |
| Google Workspace still accepts app passwords for SMTP, which need two-step sign-in and can be switched off by an administrator. | Third-party guides only; check Google's own pages before relying on it |
| SES review and pause thresholds, as above. | [SES enforcement FAQ](https://docs.aws.amazon.com/ses/latest/dg/faqs-enforcement.html) |

## Paired and live delivery checks

- Live Amazon delivery with PDFs up to 1 MiB, opened in mail apps, and the protected report download.
- With Waitron A2010 on a paired box: the invitation digits choose a first PIN on a till or set a password on the
  Dashboard, the recovery digits work in **Forgot PIN?** and in the **Password** field, and each expiry time shows
  the right time zone.
- A collection order’s receipt with its link, its “order ready” email and all seven booking emails, with a paired
  box on Test Cloud. Local Mailpit tests check only local delivery.
- A pause notice through real Amazon, live invitation delivery, feedback and retry.
- The production mail limits are undecided. Booking and “order ready” emails share the bounce pause, the hourly
  limit per recipient and the queue’s size with receipts, so they can stop receipts too. Settle the shared pause and
  D102 before switching on real delivery.
