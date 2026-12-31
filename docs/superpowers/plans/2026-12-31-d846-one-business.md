# D846 · Transfer one business and its venues

## Reuse search

Cloud `758c2cd5f`. Server filenames default to `packages/registration/src`.

`rg -l 'organisation_id|organisationId|organisations' packages/*/src apps/portal/src`

| Keep these readers | One hidden group per business |
| --- | --- |
| Billing | Same prices per venue, payment method per business (`billing-charges.ts:13`, `billing-store.ts:135`). Each new group starts on the older free test plan (migration 042) (`organisation-plans.ts:95`). |
| Allowances | None move from account to business. Email counts sends and limits by venue and recipient (`relay-connection.ts:116`, `relay-bounds.ts:77`). Registered SMS and address searches stay per account, other allowances per venue (`billing-allowances.ts:103–116`). |
| Staff and support | Members see that business’s boxes. Registration needs permission. Support covers one business or venue (`installations.ts:288`, `pairing.ts:72`, `support-grants.ts:138–147`). |
| Recovery and translation | Box recovery limits access to its business (`owner-recovery.ts:243`). Restore and consent check the venue’s owner (`packages/backups/src/recovery.ts:137`, `packages/translation/src/consent.ts:11–12`). |
| Other readers | Alerts and remote access follow ownership (`monitoring.ts:238`, `packages/account-http/src/remote-access.ts:30`). History, usage and votes split by business (`security-audit.ts:114`, `usage-metering.ts:217`, `packages/account-http/src/country-feature-requests.ts:85`). Invoice letters stay account-wide (`venue-letters.ts:41–47`). |

- `rg -n 'lockBlankBusiness|matchingTaxBusinesses|lockOwnedOrganisations' packages/*/src` found the locks and tax ID checks to share in `account-businesses.ts:16–73`. Replace first-group selection at line 119 and `setup-pairing.ts:185–186`.
- `rg -n 'businessLabels|transferAll|businessJoin' apps/portal/src` found the forms below. Keep duplicate-name labels. Remove group choices and plural actions.

## Current design

- Round seven `portal-mockups-7.html:22`, **5 Business**, and [Business](../specs/2026-12-28-portal-layout-design.md#business), portal design approved 28 December 2026. Written scope excludes the drawing’s venue transfers.
- Lane K `queue.md` D846, owner 31 December 15:20, “Yes to both (Recommended)” replaces the temporary group rules.

## Pieces used

- `apps/portal/src/account-businesses-screen.ts` keeps UI Core cards, inputs, buttons, modal and notices, `page-parts.ts` rows and focus, `business-labels.ts` names.
- `owner-transfer-screen.ts` keeps recipient, errors and history, `dates.ts` deadlines and `app.ts:1686` confirmation through `action-window.ts`.

## Waitron first (watcher, 31 December 19:50)

- [ ] At `74270031ed`, test `apps/server/src/cloud-client-go-live.test.ts` with the server’s focused Vitest run. Watch a completed automatic switch to B fail, then extend only the existing business exception in `cloud-client.ts:118–134` to the group. Keeping A’s group would misidentify B when A still has another venue (Cloud `packages/account-http/test/pairing.test.ts:1585–1588`). Reject changed IDs before completion or on manual pairing, mismatched registration, changed venue or request and altered saved results. Check lost replies and retries with the signed practice IDs (`cloud-pairing.ts:249,417–438`). Rerun to green.

```text
Land-check:
product: 1-6
tests: 25-90
files:
- apps/server/src/cloud-client.ts
- apps/server/src/cloud-client-go-live.test.ts
- docs/backlog.md
```

## Cloud after Waitron and Cloud #1909

Run each named case through `scripts/test-postgres.mjs` before and after the smallest fix. Check the expected failure, then a pass. Build the portal before browser runs.

- [ ] **Add and register.** In `packages/account-http/test/account-businesses.test.ts`, `pairing.test.ts` and `billing-account.test.ts`, add A and B concurrently from zero, then register two venues for B. Expect two groups. Lock the account, match country and normalised tax ID across owned businesses, reuse a match or eligible blank, otherwise create a fresh owned group. Reject conflicting names, duplicate setup and, newly, duplicate tax IDs on billing edits and unauthorised choices. Preserve demo and recovery restrictions.
- [ ] **Go live.** In `packages/account-http/test/pairing.test.ts:1539–1589`, switch A to existing B or new C. Race two groups for C and expect one C. At start and completion lock the owner account for update before groups, recheck ownership and billing, refuse a switch under limited recovery. In `pairing.ts:57–67,182–263,429–442` move the venue’s two IDs together, preserving siblings and backup checks. Keep signed practice IDs on the request. Read both IDs and names from the result’s pair for completion, status and lost replies. Returning A would save the wrong group on the box.
- [ ] **History.** Reset disposable shared groups before migration 154. Make `legal_businesses.organisation_id` unique. Replace venue/group references with venue-only references for support grants, translation consents and the three history tables in migration 145. Keep business/group history keys and immutable records. Update migration lists, counts and fixtures. Only on group change, revoke venue grants with the acting owner ID, withdraw venue consent and move the venue’s signing record with it. Test ended and active rows. In `usage-metering.test.ts` add a snapshot under A and delete after switching to B. Match removal to the original addition by point and venue in `usage-metering.ts:99–126`, keeping unrelated mismatches refused. Expect both balances unchanged after the pair.
- [ ] **Transfer.** In `packages/registration/test/owner-transfer.test.ts` offer A with zero or two venues. Keep the same 202 for senders. At acceptance lock the recipient account before matching tax IDs, refuse duplicates and unfinished recovery. Only A and its venues move and lose mail settings, payment choice, sender support and translation access. B keeps rights, settings and charges. Remove `transfer_businesses_changed` and its wording. Adding B leaves A’s offer valid. List this change (`pairing.test.ts:1814–1845`), the switch above and portal checks under “Changed test checks”.
- [ ] **Portal.** In the browser files below check Enter adds without a group field but cannot send. **Transfer business** / **Traspasar negocio** shows only A and its venues. Check cancellation and acceptance. Lane P reads both languages and themes at 390 and 1280. Update guides and backlog. Mark the temporary group wording at design lines 193–198 superseded. Release the Waitron change to participating boxes before deploying Cloud.

No venue-only or bundled offers, cross-account tax ID rules or data conversion. Reset disposable rows only. Whoever lands second combines G’s Start payment and J’s D847/D848 edits.

```text
Land-check:
product: 180-394
tests: 280-510
files:
- packages/registration/src/account-businesses.ts
- packages/registration/src/setup-pairing.ts
- packages/registration/src/pairing.ts
- packages/registration/src/owner-transfer.ts
- packages/account-http/src/account-businesses.ts
- packages/registration/src/usage-metering.ts
- packages/registration/test/usage-metering.test.ts
- packages/registration/test/support-grants.test.ts
- apps/portal/src/api.ts
- apps/portal/src/owner-transfer-controller.ts
- docs/superpowers/specs/2026-12-28-portal-layout-design.md
- packages/registration/src/index.ts
- packages/registration/src/migrate.ts
- packages/registration/migrations/154_one_business.sql
- packages/registration/test/owner-transfer.test.ts
- packages/registration/test/*migration*.test.ts
- packages/registration/test/fixtures/allowance-schema.ts
- packages/registration/test/fiscal-registry-schema.test.ts
- packages/registration/test/registration.test.ts
- packages/registration/test/relay-worker.test.ts
- packages/registration/test/schema-compatibility.test.ts
- packages/registration/test/staff-problem-reports.test.ts
- packages/translation/test/result-storage-upgrade.test.ts
- packages/account-http/src/billing-account.ts
- packages/account-http/test/account-businesses.test.ts
- packages/account-http/test/billing-account.test.ts
- packages/account-http/test/pairing.test.ts
- apps/portal/src/account-businesses-screen.ts
- apps/portal/src/owner-transfer-screen.ts
- apps/portal/src/locale.ts
- apps/portal/test/account-businesses-browser.test.ts
- apps/portal/test/account-pages-browser.test.ts
- apps/portal/test/owner-transfer-browser.test.ts
- apps/portal/test/venue-fit-browser.test.ts
- packages/account-http/README.md
- docs/cloud-signup-implementation.md
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-31-d846-one-business.md
```
