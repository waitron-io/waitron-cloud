# Venue and node registration

The agreed Waitron signup and connection journey, signed matching-code pairing, renewable installation
credentials, replacement and revocation are implemented locally. The
[pairing contract](../superpowers/specs/2026-09-23-venue-pairing-design.md) fixes proof format, expiry,
attempt limits and binding.

## Decisions and limits

- Pairing requires current Cloud approval to add venues and current local administrator approval; one
  person may hold both. A venue belongs to one organisation. The owner approved matching-code
  confirmation between signed-in local Waitron and Cloud.
- Keep venue identity stable across replacement and issue fresh installation credentials.
- Restoring data alone must not grant primary authority, and a returning old server follows Waitron's
  recovery rules. Cloud revocation alone, or the owner's confirmation that the old server is
  unavailable, does not prove that an offline server has stopped trading. Recovery approval also
  requires acceptance of data loss, and replacement its own explicit confirmation.
- Replacement uses fresh keys and has separate local-manager and Cloud-owner confirmation.
- An owner can approve replacing a box that is still registered, with no wait (owner, 2026-12-23). If
  it was in contact in the last five minutes, the approval page warns before the press. The new
  box replaces exactly the one named at approval, and keeps the venue's Cloud name and addresses.
  A box connected after the old one was removed also takes over a kept printed address, and the owner's page says so.
- Except on a go-live request, when an owner of the organisation that holds a venue approves its waiting box
  with the right code, but under another business where they may add venues, Cloud refuses and tells that owner why. It also tells that box, when the box
  next asks. Other people's attempts cannot create that note, and an owner's earlier note stays.
- When a test box, or a second go-live request, asks for a venue that is already live, Cloud tells only an
  owner who chose the business that holds it, at approval. The box is not told, and everybody else gets the general refusal.
- A connected box can [ask which venues share its tax ID](../waitron-integration-contract.md#ask-which-venues-share-a-tax-id)
  and tell Cloud the letters its invoice numbers start with (owner, 2026-12-30). Cloud never warns about a venue in
  another account, because that would reveal who uses Waitron.
- Local business confirmation stays required.
- Keep pairing, machine-proof and access-lease formats in Waitron's published
  `@waitron-io/contract`; Cloud keeps its configured trust and fixed wire vectors.
- Five wrong codes against a known request UUID close that request. That known-ID denial remains a
  deliberate guess-limit trade-off. Keep request UUIDs out of logs and choose ingress or reissue
  mitigation before changing the five-attempt rule.
- Old backups remain sensitive; no new retention policy is chosen. External proxy logging
  and production secret custody remain deployment responsibilities.

## Open

- Qualify setup pairing version 5 with the released Waitron client on a
  fresh installed test box. Setup can sign in to Cloud during Prepare. Qualifying
  that and sign-up, address lookup and test relay use during setup remains open. The
  [setup pairing plan](../superpowers/plans/2026-11-20-cloud-setup-pairing.md)
  tracks that slice.
- Test that restoring data alone does not grant primary authority and that a returning
  old server follows Waitron's recovery rules.
- Add the final-backup handover after stopping writes during a planned move.
- Qualify production activation, route-switch interruption checks, production service setup and
  [replacing a box](../waitron-integration-contract.md#pairing-version-3-and-managed-stream-version-2)
  that is still registered. Expand diagnostics and planned-handover support before production rollout.
- Qualify live uploads after replacement with temporary writer access. The
  [local checks](../../packages/backups/test/venue-service-replacement.test.ts) cover
  the same node and signer after the old grant lifetime. Pairing alone does not
  withdraw a persistent key. A different signer stays out of scope until A1425.
  The A1018 selected-successor retirement adapter remains separate.
- Before public exposure, choose exact retention cutoffs for installation operation
  results and pairing requests, and define revocation-audit retention separately. The cleanup command
  enables no category automatically.
- Choose audit retention for the immutable customer audit events of pairing approvals, credential
  renewals and revocations.
- Rehearse the coordinated issuer key rotation in the selected deployment
  ([outage drill](../control-plane-outages.md)).
- Measure per-IP denial-of-service behavior for venues sharing NAT and known request IDs.
- Before production, provision the separate [pairing](../pairing-code-keys.md) and
  [recovery](../recovery-code-keys.md) code keys, execute the stopped-writer upgrade
  and apply the existing retention policy to legacy backups.
- Repeat the [database recovery drill](../database-recovery.md) with the selected provider's deployment
  credentials, backups, replication, routing, monitoring and realistic data volume before launch. The
  local timings are fixture measurements, not service objectives.

## Connecting a new box (D773)

A box's sign-in request lasts one hour, and the page returns to the box by itself when it ends. An account's first
passkey or app connects the box without a second sign-in, and an app's key can last 15 minutes. Without the passkey, the
password and the emailed code connect it, with a recovery code if any is unused; with an app, the password and the app's
code or a recovery code. The box's link opens `/connect-box`, where a new owner connects with one email and one password.
This is proved by browser tests against a local Cloud, not with a released Waitron box.

Still open on the live machine: update the account service, then set `pendingLifetimeMs` to 900000
([why in that order](../authenticator-app.md#configure-a-local-account-worker)).

## Shared addresses and replacement boxes

An owner can approve a new box in place of one still registered,
and it keeps the guest and staff addresses; this is proved locally only.
On shared Wi-Fi, address limits can still block backups, relay, translation,
billing display, error reports, tunnel setup, staff certificates, address lookup,
owner recovery and handovers. A known box ID can exhaust the preliminary checks
for contact too. Keep installation IDs out of guest pages, headers and replies.
Slow uploads on other paths can still occupy all eight account requests and delay contact.
See [D758](../superpowers/plans/2026-12-23-d758-box-allowance.md).
Planned and emergency moves to a spare are [built for live venues but switched off](guest-menu.md#handover-and-the-spain-guest-check). The A1018
retirement adapter remains separate. In a local Waitron trial at `1a387f29b6`
(`handover-emergency-followed.test.ts`, “a newer spare takes over”, with a Cloud job
after placing the copy), the registered box renewed but the spare without a transfer
sent no request on its first turn as primary. Cloud can therefore warn about the old box
even while the spare serves the venue.
