# Spain pilot and independent countries (P3, D112-S)

The [Replacement P3](../superpowers/plans/2026-10-22-cloud-global-country-split.md)
leaves public hosting beyond the Spain account portal, DNS/certificate delivery and
provider qualification open. The [one-host setup](../../deploy/one-host/README.md) passed local rehearsals of
sign-up, pairing, password reset, the guest menu, go-live, the nightly backup and certificate renewal, with
stand-ins for Amazon, Let's Encrypt, the tax agency check and the Waitron release.

**Open before the pilot:**

- The owner's [live email step](../production-email-implementation.md#what-the-live-step-needs) at Amazon Paris.
- Before `CLOUD_PREPARATION_GO_LIVE` is turned on: a real snapshot upload and restore across
  [go-live](../../deploy/one-host/README.md#take-a-preparation-venue-live) with an unmodified release, a Waitron
  release that reads [`wentLive`](../waitron-integration-contract.md#take-a-preparation-venue-live-in-local-checks)
  (its `main` does), and the menu gap measured on the deployed gateway.
- The guest-only tunnel and menu switch on the Spain deployment, and the
  [public guest check](../test-cloud-service-controls.md#check-the-public-menu-as-a-guest) with the ordinary settings.
  The D713 named-box exception goes, with the other pilot settings, once it passes.
- On the live machine: update the account service, then set `pendingLifetimeMs` to 900000
  ([why in that order](../authenticator-app.md#configure-a-local-account-worker)).
- Confirm the speed from the pilot machine's own processor figures. On a local machine of its size, one address
  flooding the menu made the portal just miss its speed target.
- The [nightly backup](../database-recovery.md#nightly-backup-to-madrid-and-paris): switch-on, one
  real restore from Paris, one night skipped on purpose to see the alert, a tested repair for a box
  paired after the backup, a list of deletions kept outside the database to repeat after a restore,
  and moving the machine's Amazon address. If the public address changes, boxes with
  [Waitron #6884](https://github.com/clintongormley/waitron/pull/6884) find the new one by themselves; on an earlier
  version, [restart the box or turn remote access off and on](../database-recovery.md#open-traffic).
- Switch on [automatic certificate renewal](../../deploy/one-host/README.md#renew-the-certificate): the live
  certificate ends on 7 March 2027. The [outside monitor](../../deploy/outside-monitor/README.md) can email the
  operator once at 21 days or fewer left, after its installer is run again on its host.

**Open for demos and later:**

- [D716](../superpowers/plans/2026-12-11-d716-one-cloud-venues.md) needs a Waitron release that reads the Cloud demo
  expiry (its `main` does) before demo signup opens. Before opening demo menus, retire expired demos’ public DNS
  records; the allocator reuses addresses after cleanup removes the placement.
- Keep ordinary customer admission off while the gateway and demo onboarding checks are open.
- The billing slice will add free promotions for preparation and real venues.
- Rebuilding Spain in Paris, monitoring from a second EU provider and amending the D101 data rule. The
  [D116 local rehearsal](../database-recovery.md#latest-local-one-host-run) is done.
- When booking the live rehearsal of the worldwide deployment request, ask the owner to approve a dedicated GitHub
  App installed only on waitron-cloud, its repository Actions write grant, protection for the reviewed
  and request branches, and one live synthetic dispatch.

**Limits.** No country customer/venue copies or country operator authority belong worldwide.
D608 owns the one-owner rule and swap-owner function. P7 owns wider outside monitoring.
Provider operations, deployment, spending and live email retain separate authority gates.
