# D684 — Keep the public menu link after a planned box handover

During D676, the spare became primary but the same menu link returned 503. Cloud kept its
previous placement. Ordinary replacement requires revocation and owner approval
(`packages/registration/src/index.ts`). After a signed planned move on Test Cloud, the promoted box
serves that same HTTPS link. [Customer-menu design §7](https://github.com/clintongormley/waitron/blob/ea8d5a06c30495a8fbe8205df05743b7e8974880/docs/superpowers/specs/2026-11-24-customer-menu-design.md#7-cloud-in-waitron-cloud-its-own-plan)

**Owner decision.** “Yes, planned only (Recommended)” (2 Dec picker, `desk/done/20261202-2133-g-d684.md`).
The watcher cleared the plan with changes at 22:24 in Lane G’s `questions.md`. The move transfers guest
and staff routes, revokes A’s Cloud credentials and lets B exchange its request for a fresh staff
certificate. Backups and staff email relay stop until you reconnect them. The proposed hold can add
up to 20 seconds to emergency activation under qualified clocks. After an outage, the owner approves
the replacement in Cloud. This work covers local boxes on Test Cloud. Hosted, production and fiscal
changes are outside scope.

**Live confirmation.** B asks A through a new signed peer-status request kind. A checks that its current
chart names B as sole primary, this exact controlled handover still fences A and no emergency has been
declared. A checks B’s fresh Cloud and tunnel public keys against the signed acceptance it holds. A
signs one live confirmation with its current Cloud installation key, covering its own configured Cloud
origin, venue and installation, the handover, successor, both new public keys, and issue and expiry
times. B signs the Cloud request and binds the exact confirmation into it. The live confirmation
replaces the advance statement. Lanes I and G will agree its format and timing before building.

**Timing proposal.** Save a 20-second hold on A’s handover before signing, under the same gate as
emergency activation. The confirmation expires 15 seconds after the hold starts. An emergency
declaration stops new confirmations, and a clock step or restart must never shorten the hold. Cloud
requires a known clock difference of at most 2 seconds and subtracts that margin from expiry. Refuse
if the 3-second database budget cannot fit before that deadline. Recheck under the installation lock
and bound the commit on the database side, using `ses-feedback-transaction.ts` as a starting point.
An HTTP timeout alone cannot recall a sent commit (`packages/registration/src/transaction.ts:19`).
Keep owner reconnection if the timing bound through commit and restart cannot be established, the
clocks disagree by more than 2 seconds or their difference is unknown, A cannot confirm, or two
takeovers happen before Cloud sees the first.

1. **A1818 PR 1, Lane I.** Add the shared format in `packages/contract`, persist new keys via
   `handover-acceptance.ts`, add the new request and Cloud signature in `peer-status-api.ts`, save the
   hold on the node’s handover operation (including a migration if storage needs it), and wait at the
   gate in `handover-emergency-api.ts`. `handover-controlled.e2e.test.ts` checks the hold through a
   restart and emergency activation. Estimate 250 code and 150 test lines.
2. **D684 PR 2, Lane G, after PR 1 lands.** Add the test-only reader in `account-http/src/app.ts`. Reuse
   freshness and IP and source rate limits. Lock organisation, venue and current installation, and
   derive scope from A’s row. A portal revocation or replacement that wins the lock takes precedence.
   Refuse stopped or ineligible remote access and staged cell moves. Reuse registration supersession,
   monitor reset and `placement.ts` to revoke A and replace its peer on the retained placement in one
   transaction. The reconciler publishes the route. An authenticated retry reads the committed move
   only for the matching current successor and peer. Real PostgreSQL in `tunnel-provision.test.ts`
   checks deadline, wrong binding, stopped access, concurrent revocation, lost reply and a return with
   fresh keys. Keep the existing `public-gate.test.ts` cache checks. Estimate 250 code and 180 test lines.
3. **A1818 PR 3, Lane I.** In `cloud-worker.ts`, recheck the chart and source fence before asking for
   confirmation after local commit and on retry. Verify Cloud’s reply. `cloud-worker.test.ts` checks
   stale operation refusal and retry after restart. Estimate 110 code and 80 test lines.

**Paired checks in Test Cloud’s automatic mode.** After a planned A-to-B handover, B obtains an
unexpired confirmation and holds it. A declares an emergency, waits out the hold and regains
primary. Only then B submits the confirmation. Cloud refuses it as expired, keeps the route at A
and still accepts A’s credentials. In the control without an emergency return, B serves trusted
HTTPS 200 on the same menu, dish, photo, bundle and font URLs. Check the staff connection and that
the fenced source cannot serve. Keep the switch off for normal Test Cloud use until both cases and
the timing bound pass. Record the result in the Cloud public-menu backlog. Each PR has a three-hour
budget to open and two reviews that run the code.
