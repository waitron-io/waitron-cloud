# D846 · Transfer one business and its venues

## Reuse search

Cloud `758c2cd5f`. Server filenames default to `packages/registration/src`.

`rg -l 'organisation_id|organisationId|organisations' packages/*/src apps/portal/src`

| Keep these readers | One hidden group per business |
| --- | --- |
| Billing | Same prices per venue, payment method per business (`billing-charges.ts:13`, `billing-store.ts:135`). Each new group starts on the older free test plan (migration 042) (`organisation-plans.ts:95`). |
| Allowances | None move from account to business. Email counts sends and limits by venue and recipient (`relay-connection.ts:116`, `relay-bounds.ts:77`). Registered SMS and address searches stay per account, other allowances per venue (`billing-allowances.ts:103–116`). |
| Staff and support | Members see that business’s boxes. Registration needs permission. Support covers one business or venue (`installations.ts:288`, `pairing.ts:72`, `support-grants.ts:138–147`). |
| Recovery and translation | Box recovery reuses the enrolment requirement in `owner-recovery.ts` and keeps existing permissions. Restore and consent check the venue’s owner (`packages/backups/src/recovery.ts:137`, `packages/translation/src/consent.ts:11–12`). |
| Other readers | Alerts and remote access follow ownership (`monitoring.ts:238`, `packages/account-http/src/remote-access.ts:30`). History, usage and votes split by business (`security-audit.ts:114`, `usage-metering.ts:217`, `packages/account-http/src/country-feature-requests.ts:85`). Invoice letters stay account-wide (`venue-letters.ts:41–47`). |

- `rg -n 'lockBlankBusiness|matchingTaxBusinesses|lockOwnedOrganisations' packages/*/src` found the locks and tax ID checks to share in `account-businesses.ts:16–73`. Replace first-group selection at line 119 and `setup-pairing.ts:185–186`.
- `rg -n 'businessLabels|transferAll|businessJoin' apps/portal/src` found the forms below. Keep duplicate-name labels. Remove group choices and plural actions.

## Current design

- Round seven `portal-mockups-7.html:22`, **5 Business**, and [Business](../specs/2026-12-28-portal-layout-design.md#business), portal design approved 28 December 2026. Written scope excludes the drawing’s venue transfers.
- Lane K `queue.md` D846, owner 31 December 15:20, “Yes to both (Recommended)” replaces the temporary group rules.
- The watcher cleared `34644528e` with changes on 31 December at 20:00 and confirmed the release check and wording at 20:08. Land Waitron, then Cloud (a), then Cloud (b). Keep all three changes together within 400 product and 600 test lines.
- **Owner decision, 31 December 20:42.** “Both businesses (Recommended)” (Lane K, watcher’s recovery note). Keep the email link and box approval. Box recovery clears an earlier restriction and restores the rights of current memberships after fresh enrolment. Existing limits stay until then (watcher 20:56).

## Pieces used

- `apps/portal/src/account-businesses-screen.ts` keeps UI Core cards, inputs, buttons, modal and notices, `page-parts.ts` rows and focus, `business-labels.ts` names.
- `owner-transfer-screen.ts` keeps recipient, errors and history, `dates.ts` deadlines and `app.ts:1686` confirmation through `action-window.ts`.

## Waitron first

- [ ] At `74270031ed`, test `apps/server/src/cloud-client-go-live.test.ts` with the server’s focused Vitest run. Watch a completed automatic switch to B fail, then extend only the existing business exception in `cloud-client.ts:118–134` to the group. Keeping A’s group would misidentify B when A still has another venue (Cloud `packages/account-http/test/pairing.test.ts:1585–1588`). Reject changed IDs before completion or on manual pairing, mismatched registration, changed venue or request and altered saved results. Check lost replies and retries with the signed practice IDs (`cloud-pairing.ts:249,417–438`). Rerun to green.

- [ ] Correct the claim in `docs/developers/cloud-connection.md` that Go live always stays in the same group.

```text
Land-check:
product: 1-6
tests: 25-90
files:
- apps/server/src/cloud-client.ts
- apps/server/src/cloud-client-go-live.test.ts
- docs/developers/cloud-connection.md
- docs/backlog.md
```

## Cloud after Waitron and Cloud #1909

Release Waitron to participating boxes before deploying Cloud. Whoever lands second combines G’s Start payment and J’s D847/D848 edits. No venue-only or bundled offers, cross-account tax ID rule or data conversion.

For each change, see the named case fail for the expected reason, then pass after the smallest fix. Use and reset only the disposable `cloud_test` database (`scripts/test-postgres.mjs:100`). Update migration lists, counts and fixtures in each PR. Under “Changed test checks” list each changed assertion, including every isolation check, with its old and new expectation.

### Cloud (a) · Go live can move a venue between groups

- [ ] **Go live.** In `packages/account-http/test/pairing.test.ts:1539–1589`, move one venue from A to existing B or new C in its own group. Leave A’s other venue alone. Race two groups for C and expect one C. At start and completion lock the owner account before groups, recheck ownership and billing and keep the backup checks. Match by country and normalised tax ID across the owner’s businesses.
- [ ] **Replies.** In `pairing.ts:57–67,182–263,429–442` change the venue’s business and group IDs together and move its mail signing record. Keep the signed practice IDs on the request. Check that completion, status and retries after a lost reply return both IDs and names for the saved result. Correct the Go live contract at `docs/waitron-integration-contract.md:686–702`.
- [ ] **Pending offer.** In `packages/account-http/test/pairing.test.ts:1824–1845` check that creating B through Go live leaves A’s offer valid and B with the sender. Keep the refusal for additions to A’s group until (b).
- [ ] **Migration 154.** Keep the venue and group together on support grants and translation consents. Use `ON UPDATE CASCADE` on both links so venue access and consent follow the move. Check active rows stay active, ended rows stay ended and group-wide grants stay put. Only `billing_allowance_reservations`, `remote_traffic_samples` and `remote_traffic_coverage` get venue-only links. Keep their original business and group links and history (migration 145).
- [ ] **Review fixes.** Check that a pending offer on the destination blocks the move at start and completion. Keep the original ownership date for a new group so earlier reports stay visible (watcher 20:34). In `owner-recovery.test.ts` check both businesses after enrolment, unchanged registration permission and no unrelated business.
- [ ] **Backup totals.** In `usage-metering.test.ts` add a snapshot under A and delete it under B. Match removal to the original addition by point and venue in `usage-metering.ts:99–126`. Both balances must return to their starting values. Keep refusing unrelated mismatches.

```text
Land-check:
product: 80-174
tests: 120-210
files:
- docs/cloud-signup-implementation.md
- apps/portal/test/owner-recovery-browser.test.ts
- packages/registration/src/owner-recovery.ts
- packages/registration/test/owner-recovery.test.ts
- packages/registration/README.md
- packages/account-http/README.md
- docs/superpowers/specs/2026-11-07-cloud-single-owner-lifecycle-design.md
- packages/registration/src/account-businesses.ts
- packages/registration/src/pairing.ts
- packages/registration/src/usage-metering.ts
- packages/registration/src/migrate.ts
- packages/registration/migrations/154_go_live_groups.sql
- packages/account-http/test/pairing.test.ts
- packages/registration/test/usage-metering.test.ts
- packages/registration/test/support-grants.test.ts
- packages/translation/test/consent.test.ts
- packages/registration/test/*migration*.test.ts
- packages/registration/test/fixtures/allowance-schema.ts
- packages/registration/test/fiscal-registry-schema.test.ts
- packages/registration/test/registration.test.ts
- packages/registration/test/relay-worker.test.ts
- packages/registration/test/schema-compatibility.test.ts
- packages/registration/test/staff-problem-reports.test.ts
- packages/translation/test/result-storage-upgrade.test.ts
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-31-d846-one-business.md
```

### Cloud (b) · One business per group and per transfer

- [ ] **Migration 155.** Before changing anything, count groups with more than one business. If any exist, stop with a plain message giving that count. Test two shared groups with different numbers of businesses and verify the data, schema and migration list are unchanged. Otherwise make `legal_businesses.organisation_id` unique and test that a second business in the group fails.
- [ ] **Release notes.** Include a one-line read-only query counting distinct groups with more than one row in `legal_businesses`, grouped by `organisation_id`. Ask the owner to run it before releasing to `es.waitron.io`. No Spain access now and no deletion there.
- [ ] **Add and register.** In the account HTTP tests add A and B concurrently from zero, then register two venues for B. Expect two groups. Lock the account first. Reuse a matching business or eligible blank, otherwise create a new owned group. Reject conflicting names, duplicate setup, unauthorised choices and duplicate tax IDs within the account. Preserve demo restrictions.
- [ ] **Transfer.** Offer A with zero or two venues. Keep the same 202 for senders. Lock the recipient account before checking tax IDs at acceptance. Refuse duplicates and unfinished venue recovery. Only A and its venues move and lose mail settings, payment choice, sender support and translation access. B keeps rights, settings and charges. Extend the pending offer check to Account and setup (`packages/account-http/test/pairing.test.ts:1814–1845`). Remove `transfer_businesses_changed` and its wording.
- [ ] **Isolation.** Give separate businesses separate groups in the tests below. Keep checks for mismatched IDs, other owners, payment history, venue moves during verification, wrong-business pairing, account allowances and invoice letters. In `plan-permissions.test.ts:249` use another valid reference to the same group to prove the waiting plan change still lets it through.
- [ ] **Portal.** Build before browser runs. Remove the group chooser and plural actions. Enter adds a business but cannot send an offer. **Transfer business** / **Traspasar negocio** shows only A and its venues. Check cancellation and acceptance. Lane P reads the changed words in English and Spanish, light and dark, at 390 and 1280. Update guides and backlog and mark design lines 193–198 superseded.
- [ ] **Duplicate tax ID.** Test both refusals below. Handle the billing refusal before the uncertain or invalid errors in `billing-controller.ts:183–187`. Check it in `billing-tax-details-browser.test.ts`.

| Where | English | Spanish |
| --- | --- | --- |
| Billing edit | Another business in your account already uses this tax ID. | Otro negocio de tu cuenta ya usa este NIF. |
| Accept transfer | You can’t accept this transfer because a business in your account already uses this tax ID. | No puedes aceptar este traspaso porque un negocio de tu cuenta ya usa este NIF. |

On 31 December 2026 at 22:14 the watcher changed the acceptance wording above.
See `transferDuplicateTax` in [the portal translations](../../../apps/portal/src/locale.ts).
At 23:44 the watcher cleared removing the owner's access to an unnamed setup group
left with no tax ID, venues or other members. Keep its history and record the local
approval at the destination too.

```text
Land-check:
product: 100-220
tests: 160-300
files:
- packages/registration/src/account-businesses.ts
- packages/registration/src/setup-pairing.ts
- packages/registration/src/owner-transfer.ts
- packages/registration/src/index.ts
- packages/registration/src/migrate.ts
- packages/registration/migrations/155_one_business.sql
- packages/registration/test/owner-transfer.test.ts
- packages/registration/test/billing-store.test.ts
- packages/registration/test/billing-venues.test.ts
- packages/registration/test/billing-schema.test.ts
- packages/registration/test/billing-payments.test.ts
- packages/registration/test/billing-display-machine.test.ts
- packages/registration/test/address-lookup-admission.test.ts
- packages/registration/test/venue-letters.test.ts
- packages/registration/test/pairing.test.ts
- packages/registration/test/*migration*.test.ts
- packages/registration/test/fixtures/allowance-schema.ts
- packages/registration/test/fiscal-registry-schema.test.ts
- packages/registration/test/registration.test.ts
- packages/registration/test/relay-worker.test.ts
- packages/registration/test/schema-compatibility.test.ts
- packages/registration/test/staff-problem-reports.test.ts
- packages/translation/test/result-storage-upgrade.test.ts
- packages/backups/test/plan-permissions.test.ts
- packages/account-http/src/account-businesses.ts
- packages/account-http/src/billing-account.ts
- packages/account-http/test/account-businesses.test.ts
- packages/account-http/test/billing-account.test.ts
- packages/account-http/test/billing-method-routes.test.ts
- packages/account-http/test/pairing.test.ts
- apps/portal/src/api.ts
- apps/portal/src/billing-controller.ts
- apps/portal/src/owner-transfer-controller.ts
- apps/portal/src/account-businesses-screen.ts
- apps/portal/src/owner-transfer-screen.ts
- apps/portal/src/locale.ts
- apps/portal/test/account-businesses-browser.test.ts
- apps/portal/test/account-pages-browser.test.ts
- apps/portal/test/billing-tax-details-browser.test.ts
- apps/portal/test/owner-transfer-browser.test.ts
- apps/portal/test/venue-fit-browser.test.ts
- packages/account-http/README.md
- docs/superpowers/specs/2026-12-28-portal-layout-design.md
- docs/cloud-signup-implementation.md
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-31-d846-one-business.md
```
