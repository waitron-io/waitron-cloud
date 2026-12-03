# D685 · Keep the menu and staff links after an emergency handover

If the main box A fails, the spare B can take over locally while Cloud still points to A. Keep the same guest menu and staff links when the owner reconnects B on Test Cloud.
On 2 December at 22:28 the owner asked “And follow up with for emergencies too” after answering D684 “Yes, planned only”.
Lane J’s queue and the watcher at 16:10 on 3 December call for a design first. Build after the D684 Cloud implementation PR lands. Take changes to who can move the address to the owner via the watcher. [D684 plan, Cloud #1568](https://github.com/waitron-io/waitron-cloud/pull/1568)

## Use the existing Cloud owner approval

On B, sign in again as a manager with **Manage boxes**, check the recovery copy, and declare that A is switched off, no other recovery is running and recent activity may be missing.
`sourceSilent` accepts an unreachable A, refuses an unverified answer, and at activation also accepts A’s signed restriction naming B. B rechecks that its chart still names A as main and signs the updated local chart on promotion.
A network break can look like a power cut. The declaration and chart use Waitron’s local box identity and trust between boxes. Cloud recognises the separate installation signing key. [Sign-in and silence](https://github.com/clintongormley/waitron/blob/197514f913645c92bf99c2fad335e773d683dc5d/apps/server/src/handover-emergency-api.ts#L269-L335) · [Declaration](https://github.com/clintongormley/waitron/blob/197514f913645c92bf99c2fad335e773d683dc5d/apps/server/src/handover-emergency-api.ts#L595-L702) · [Local key](https://github.com/clintongormley/waitron/blob/197514f913645c92bf99c2fad335e773d683dc5d/apps/server/src/handover-signing.ts#L28-L46) · [Activation](https://github.com/clintongormley/waitron/blob/197514f913645c92bf99c2fad335e773d683dc5d/apps/server/src/handover-activation.ts#L124-L165)

Once B runs the venue, the Cloud organisation owner confirms the venue in Cloud, revokes A, approves B’s fresh connection for that venue and finishes on B. That approval is Cloud’s evidence that the takeover is authorised.
Pairing checks the venue, business, environment and approval. Registration requires owner authority to replace a different key and requires the current installation to be revoked first.
B renews for its own lease and provisions a fresh tunnel key. The Test Cloud route can retain both names and the address in the same cell and port. B needs a fresh staff certificate. [Pairing](../../../packages/registration/src/pairing.ts#L90-L159) · [Registration](../../../packages/registration/src/index.ts#L200-L267) · [Provisioning](../../../packages/account-http/src/tunnel-provision.ts#L25-L60) · [Placement](../../../packages/remote-access/src/placement.ts#L79-L127)

Check how B gets the existing Cloud venue ID from the promoted copy. Normal pairing sends the ID stored on B or opens a new venue if it is blank. The portal shows that choice, and **Connect again** forgets the old ID.
Pause if the portal shows **New venue**. The address belongs to the existing venue. Rehearse ordinary revoke, pair and provision first. If the flow needs a change, reuse D684’s move and readback where they fit. [Box connection](https://github.com/clintongormley/waitron/blob/197514f913645c92bf99c2fad335e773d683dc5d/apps/server/src/cloud-client.ts#L853-L908) · [Portal pairing](../../../apps/portal/src/pairing-screen.ts#L19-L31)

The 15:54 G/I agreement keeps `["planned-handover-challenge", successorCloudPublicKey]` and `["planned-handover-submit", {"payload":"…","signature":"…"}]` planned-only. B uses distinct outer request IDs and keeps the handover ID inside A’s confirmation.
If the owner wants automatic moves based on local approval alone, Cloud would need a trusted binding from the venue’s local authority to this Cloud venue, its current installation and B’s fresh keys. The watcher takes that choice to the owner before design work on it. D568’s hosting code applies only to its separate hosted emergency address. [A1818](https://github.com/clintongormley/waitron/blob/197514f913645c92bf99c2fad335e773d683dc5d/docs/superpowers/plans/2026-12-02-a1818-planned-cloud-handover.md#L7-L11) · [D568](../../waitron-integration-contract.md#emergency-hosting-display-and-code-proposed-d568)

## What you see while Cloud catches up

B can serve locally while the Cloud links are unavailable. Reconnect backups and staff email separately, as in D684. On definite refusal, show the reason and keep B’s local address usable. During a Cloud outage, wait for Cloud to return and resume the owner-approved connection.
If a reply is lost, check the same request and read back the current installation and tunnel before retrying. Show the links as ready only when they reach B.
Ordinary pairing names the venue and B’s key. Check how to hold the approval to the expected predecessor if the current Cloud box changes before pairing finishes. Any shared move rechecks that predecessor, the approved successor and owner authority under the venue lock.
Refuse stale approvals, competing successors, stopped access and pending cell moves. If Cloud and the local chart disagree after two takeovers, review the current Cloud box and approve the actual successor afresh.

Cloud refuses A’s lease renewal, configuration and tunnel requests after revocation. The gateway drops A’s WireGuard peer when it applies the new signed route list. A stale list can still send traffic to A until replacement or expiry.
The Test Cloud menu eligibility check is per venue. Measure the withdrawal window at the gateway and settle whether an earlier refusal is needed. Before reporting success, require A’s peer to be gone and fresh HTTPS responses to identify B. Browsers can still show content they already cached. [Revocation](../../../packages/registration/src/installations.ts#L140-L161) · [Gateway apply](../../../packages/remote-access/src/gateway-cli.ts#L60-L83) · [Expiry](../../../packages/remote-access/src/authority.ts#L30-L37) · [Menu gate](../../../packages/remote-access/src/public-gate.ts#L91-L95)

## When A comes back

Keep A off during the switch. An isolated A that is still running with its old chart can still serve local tills. Cloud can withdraw its own route, and Waitron restricts A once it learns the takeover.
B’s chart post is best effort. A closes its serving gate when it accepts the chart that marks it superseded. At boot, signed peer checks can detect B’s takeover and start A restricted, or show a wait when a known peer is silent. Keep A out of service while it waits.
Use the existing return steps on B. You can see that A no longer runs the venue, collect its remaining records, then wipe it and join it again as a spare. Its retired Cloud key and peer stay retired. Rejoin leaves both Cloud links on B. [Chart delivery](https://github.com/clintongormley/waitron/blob/197514f913645c92bf99c2fad335e773d683dc5d/apps/server/src/handover-activation.ts#L241-L305) · [Stepdown](https://github.com/clintongormley/waitron/blob/197514f913645c92bf99c2fad335e773d683dc5d/apps/server/src/node-membership-api.ts#L70-L105) · [Boot](https://github.com/clintongormley/waitron/blob/197514f913645c92bf99c2fad335e773d683dc5d/apps/server/src/boot.ts#L2113-L2174) · [Return guide](https://github.com/clintongormley/waitron/blob/197514f913645c92bf99c2fad335e773d683dc5d/apps/server/src/guide/en/servers.md#when-a-box-no-longer-runs-the-venue-handed-over)

## Focused checks after D684

- **Account and database.** Start in registration’s `pairing.ts`, `index.ts` and `installations.ts`. Exercise the normal owner session and pairing in `test/pairing.test.ts` and `test/registration.test.ts` with PostgreSQL. Cover wrong venue or account, revoked and stale keys, two competing successors, lost reply and readback.
- **Tunnel and gateway.** Use account HTTP’s `tunnel-provision.test.ts` and remote access’s `placement.test.ts`, `reconciler.test.ts` and `public-gate.test.ts`. Check peer removal, retained names and B’s fresh staff certificate. Stall a gateway update with an open staff connection and a warm menu cache, then check withdrawal on apply and expiry.
- **Local boxes.** Use Waitron’s `handover-emergency-declare.test.ts`, `handover-activation.test.ts` and `boot-peer-check.test.ts`. On Test Cloud, run with A powered off, then with A reachable so declaration refuses, then with B cut off from A while A’s tunnel and local tills are still reachable. Probe A locally and check Cloud withdrawal separately. Restore contact while A runs and again across reboot, check restriction and rejoin, and verify the original menu, dish, assets and staff URLs still reach B.

This design slice adds zero product or test lines. Size any later change after the ordinary-flow rehearsal. Use local boxes and synthetic venue data on Test Cloud.
