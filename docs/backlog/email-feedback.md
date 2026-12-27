# Email bounces, complaints and blocked addresses (D102)

The
[design](../superpowers/specs/2026-11-01-ses-feedback-design.md) was approved for authenticated
private-queue intake on 2026-11-01. The owner then authorised the local code and tests
(D565), accepting Stockholm `eu-north-1` and Paris `eu-west-3`, with Stockholm as the
configured default. Tasks 1–8 of the
[plan](../superpowers/plans/2026-11-02-ses-feedback-implementation.md) are built locally and
off; the [qualification guide](../ses-feedback-qualification.md) has the live profile and
handoff. The owner approved the late-feedback rule (Task 3 retains the original recipient
across later policy or configuration revisions when country, provider account, region,
purpose and configuration set still match) on 5 November, and accepted for that task that
any revoked retained key closes feedback and admission across its entire scope, with no
supported recovery path yet. The [optional Paris reader](../../deploy/one-host/README.md#read-returned-mail-in-paris) shares the sender’s recipient keys. Restaurant mail still needs a released two-purpose settings file. Open:

- A separately approved key-retirement and recovery design, including whether an unrelated
  revoked key should exceed the design's required-key refusal. On 22 December 2026 the owner
  allowed real email for the pilot before it exists: "Yes, for this owner (Recommended)". The
  [limits](../production-email-implementation.md#what-the-owner-allowed) are one owner, no key
  cancelled, returned mail read by hand and nothing sent before the owner switches it on. The
  design is due before a second customer.
- Before a second customer: delete the record of each send attempt (its time and a keyed form of
  the address) when its time is up, at the latest December 2029. Today the database refuses to
  delete those records.
- Collecting authenticated provider samples, queue encryption, IAM and real dead-letter
  transfer, operator permission provisioning, provider-only removal, production provider
  acquisition and enablement. `Rendering Failure` and other extra event types still refuse.
  The live email worker accepts one Paris settings file. A local rehearsal on 22 December 2026
  with that file and a stand-in for Amazon delivered a sign-up link and a password reset.
- Apart from that pilot, AWS resources, spending, credentials, production access and live mail
  remain unauthorised for production, and the owner makes the pilot's Amazon changes; these rules supersede the historical Paris-only and date-based enablement
  wording. The separately approved
  [Stockholm sandbox switch](../test-cloud.md#send-account-mail-to-the-approved-test-mailbox)
  admits one verified Cloud account mailbox. Qualify real receipt and sender authentication
  on the test host, then authenticated queue intake, bounce and complaint application and
  suppression.
- D101's legal, retention and supplier gates, C39's alert thresholds and D104's independent
  alert route remain open; a second country needs its own approved provider-account policy.
