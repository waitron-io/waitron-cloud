# One permission covers every email of a live restaurant: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A live restaurant's owner agrees once, and Cloud then accepts and sends every kind of email its box asks for, with no price plan.

**Architecture:** The permission row that practice restaurants use today (`relay_grants`) may also belong to a live restaurant. The restaurant's own `environment` decides which rules apply, so there is no new setting. Two messages gain an optional field for the Dashboard address to print.

**Tech stack:** TypeScript on Node 26 (`node --test`), PostgreSQL with hand-written SQL migrations, Hono, Lit.

**Spec:** the D779 design of 25 December 2026, section 8, pull request 1 (kept in lane O's ledger folder, outside this repository). The owner approved its page one on 25 December 2026.

**How claims are marked.** "Ran" = run on 25 December on a throwaway copy of head `301c8e1e0` with a trial version of this change and a throwaway PostgreSQL and Mailpit. "Reader" = run by the fresh reader of this plan, on a trial of its own. "Read" = read in the code only.

## Global constraints

- Nothing opens in production. This pull request adds no setting, starts no service and contacts no provider.
- Practice keeps its rules. Only what its box is told (departure 4 in section 3, `remoteLinks`) and may link to (Task 6) changes. Demo stays refused.
- Fixed Cloud wording only. No price plan, no billing row and no real limit for a live restaurant.
- Never edit a landed migration. Sign off every commit (`git commit -s`).
- One test run at a time, `--test-concurrency=2` at most. Read the `# tests` and `# fail` counts.

## Review focus

1. A new owner after the one who agreed lost the restaurant: they can agree, and nobody else can (Task 3).
2. Two emails of one live restaurant arriving together: both must be accepted (Task 4).
3. A live and a practice restaurant of one account: neither uses up the other's number (Tasks 2 and 4).
4. Our sending service switched off after a restaurant agreed: the box is told `enabled: false` (Task 5).
5. A practice restaurant with its pilot date passed: still no permission, never the live end date (Tasks 3 and 5).
6. A box asking for a link to another restaurant's remote address, or to a remote name it was not given: refused, nothing recorded (Tasks 6 and 7).
7. A live invoice reaching the last step before Amazon: it must leave (Task 8).

---

## 1. Reuse search

Searched in `packages`, `apps`, `deploy`, `scripts` and `docs` of this repository: `relay_grants`, `RelayGrantStore`, `readRelayConfiguration`, `privateManagementOrigin`, `canonicalOrigin`, `managementOrigin`, `remote_hostnames`, `reserveAllowance`, `lockAllowanceScope`, `AllowanceConfigStore`, `billing_allowance_versions`, `collectionMail`, `migrationNames`, `migrationRelease`, `staffEmailApproval`, `pilotEndsAt`, `emailRelay`, `consentVersion`, `staffHostname`, `organisation_single_owner`.

| Job | What exists | Use |
|---|---|---|
| Give a permission | `approveAfterSetup`, `previewAfterSetup` (`relay-grants.ts:247-273`), page `/account/staff-email` | Extended to live |
| Give a permission by operator tool | `approve` (`relay-grants.ts:180`) | Not used: it proves a public address. It keeps refusing live |
| Give a permission during setup | `issueSetup` (`relay-grants.ts:275`) | Keeps refusing live: pull request 3 |
| Tell the box about it | `readRelayConfiguration` (`relay-grants.ts:55`) | Extended |
| End it | `revoke` (`:306`), and an accepted ownership transfer (`owner-transfer.ts:94`) | As is |
| Check it on arrival and before sending | `authority` and `reserve` (`:111`, `:320`) | Extended |
| Which addresses a box may state | `privateManagementOrigin` (`test-relay-origin.ts`) | As is. `canonicalOrigin` moves there from `relay-grants.ts` so `installations.ts` can use it |
| Check a link | `relayNoticeLink`, `relayDailyReportLink` (`relay-payload.ts:101-115`) | As is, given the accepted address |
| Look up a restaurant's own remote name | `staffHostname` in the box's `remote_access` configuration (`installation_services`), which is what the box is given (`placement.ts:47-59`, `view` in `installations.ts`) | Read as is. Not the **View order** query: it reads `hostname`, which may be a name this box does not have |
| Know that somebody is the only owner | `organisation_single_owner` (`068_owner_transfer.sql:1`) | As is |
| Name the version of an agreement | `consentVersion` in `RelayConfig`; a constant in the code for translation (`translation-consent-controller.ts:4`) | Practice keeps the first; live gets a constant |
| Announce a new ability to the box | `collectionMail` on the permission | Same pattern: `remoteLinks` |
| Record each email | `reserveAllowance`, `spendAllowance` (`billing-allowances.ts`) | Extended by one option |
| Publish a monthly number | `AllowanceConfigStore.publish` | Its body becomes a function that also runs inside a caller's transaction |
| Test fixtures | `test/fixtures/relay-worker.ts`, `paid-relay.ts`, `ses-smtp.ts`, `migration-release.ts`; `account-http/test/fixtures/relay.ts`; `completedBox()` in `relay-grants.test.ts` | Extended: both `venue()` helpers get a live option |

## 2. What a restaurant can do once only this lands

**In production: nothing new.**

- The production server never passes the sending service's settings (`packages/account-http/src/server-cli.ts:103`), so the email routes answer 404 and `relay` stays undefined.
- The approval page is closed in production (`packages/account-http/src/app.ts:205` and the `staffEmailPilot` value at `:316`, both `!config.production`).
- The box itself refuses Cloud email when live (Waitron `apps/server/src/cloud-client-services.ts` and `cloud-email.ts`, `environment !== "test"`; read).

**On Test Cloud: nothing for live restaurants.** Its plan mode refuses a live restaurant before any of this is reached (`requireVenueService`; read). Practice boxes there may ask for links to their own remote address, once a box release does so.

**In tests and local runs:** a live restaurant can agree, send every kind and have each email recorded.

## 3. The code today, checked against the design

| Design row | Today, at `301c8e1e0` | Design right? |
|---|---|---|
| 3. Practice only | `031_relay_grants.sql:7`; `relay-grants.ts:66`, `:132` | Yes. 129 is the last migration, so **130** is free. The rule's name is `relay_grants_environment_check` (ran) |
| 4. Price plan needed | `paidLevel` in `readRelayConfiguration` and `authority`; `reserve` at `:354`, `:369`; `billing-allowances.ts:71` | **Partly wrong.** See 1, 2 and 3 below |
| 5. Live box's own address refused | `installations.ts:50`; approval flag at `:161` | Yes |
| 7. Ended permission still "on" | The answer never compares the agreement's version (`relay-grants.ts:55-76`) | **Incomplete.** See 4 below |
| 8. Ends with the pilot | `:223`, `:237`, `:252`, `:270`; portal `api.ts:19,61`, `staff-email-screen.ts:27,72` | Yes. See 5 below |
| Links | `relay-messages.ts:109-114`; `relay-smtp.ts:25`, `:80-88`; `relay-payload.ts:397-414` | Yes. Only the invitation and the change of address need the new field; the other three already carry their link |

Where this plan departs from the design:

1. **No billing row is created.** The record has no database link to one, and writing it works without (ran: the record was written with zero rows in `billing_businesses`). `billing-allowance-rules.ts` does not change either.
2. **Emails sent at the same moment would block each other.** Today's code first takes a shared lock on the restaurant's row, then a stronger one to write the record. With 40 live emails at once, 1 was accepted, 21 failed as deadlocks and 18 timed out; with the stronger lock taken first, all 40 were accepted (ran).
3. **The last step refuses a live invoice.** `relay-worker.ts:202` lets the paid kinds reach Amazon only in the test plan mode. Without a change, a live invoice is accepted, then ends as `failed / refused` (ran, against an offline copy of Amazon's mail server). The design does not list this.
4. **`enabled: false` only works with an end date in the future.** The box throws away an answer whose date has passed, and also `grant: null`, and goes on believing email is on (ran, with the box's own `readCloudEmailGrant`). Today a lost owner or a disabled account answers `null`; only an old agreement answers "on". This plan answers `enabled: false` for a lost owner, a disabled account, an unverified address and an old agreement. The design names only the first and the last; lane O agreed to the other two on 25 December, because the permission works in neither case. The pull request says so. A practice permission whose pilot date passed still answers `null`; the box's own pull request should treat that as off.
5. **"No end date" is stored as 31 December 9999**, because the columns cannot be empty and the box needs a future date. PostgreSQL, Cloud and the box's reader all take it (ran). The approval page shows no date.
6. **The approval page needs its own words for live.** Today's title and tick box say "staff email" and "test", which would be untrue.
7. **A new owner can replace a live permission.** Today a permission given by somebody else blocks the page until it ends, and a live one never ends (reader: `grant_conflict`). Task 3 says who may replace it.
8. **Live and practice are counted apart.** Both numbers belong to the account, not to the permission: 100 live staff emails used up practice's number, and live was then refused too (reader). Live is exempt from the permission's number, and its emails do not count in practice's.
9. **Live has its own agreement version.** Practice's version comes from the sending service's settings (`deploy/test-cloud/relay-settings.mjs:3`), and today's box sends that same fixed value during setup (reader, read). With one version for both, new live wording would end every practice permission and break setup. Live's version is a constant in the code, because its words are in the code too, so no setting is added.

## 4. Tasks

**After the rebase of 25 December:** `main` took number 130 (`130_backup_cleanup.sql`), so this migration is `131_live_relay_grants.sql`. Every pinned number below is one higher, `billing-migration.test.ts` says 87, and the upgrade test starts from release 130.

Commands are run from the repository root. In the steps, `REG` means:

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test --test-concurrency=2 --test-timeout=240000
```

and `HTTP` means the same with `--dir packages/account-http`.

### Task 1: the database accepts a live permission

**Files:**
- Create: `packages/registration/migrations/130_live_relay_grants.sql`, `packages/registration/test/live-relay-grants-migration.test.ts`
- Modify: `packages/registration/src/migrate.ts:6`, `packages/registration/test/fixtures/migration-release.ts`, and the pinned lists below

- [ ] **Step 1:** Add release 129 to `migration-release.ts`: `129:'9a6a4e60418d7c73a3b49b6d4b48464909357f4e'`.
- [ ] **Step 2:** Write the failing test "release 129 keeps its practice permission and accepts a live one after the upgrade". Build the old database with `fixture(await migrationRelease(129))` and `f.venue()`, then assert:
  - before: setting `environment='production'` is refused by `relay_grants_environment_check`;
  - after `migrate(f.pool)`: every `relay_grants` row is unchanged; `'demo'` is still refused; `'production'` is accepted;
  - `release.migrate(f.pool)` then rejects with `schema_incompatible`.
- [ ] **Step 3:** Run `REG test/live-relay-grants-migration.test.ts`. Expected: fails at the `'production'` update.
- [ ] **Step 4:** Write the migration and append its name to `migrationNames`:

```sql
ALTER TABLE relay_grants
 DROP CONSTRAINT relay_grants_environment_check,
 ADD CONSTRAINT relay_grants_environment_check CHECK (environment IN ('test','production'));
```

- [ ] **Step 5:** Update the pinned lists. These are all of them in `packages/registration` (ran: the package's whole suite, 2,711 tests), plus one in `packages/translation` (found by search):
  - 129 becomes 130 in `billing-allowance-migration`, `mail-handoff-migration`, `mail-suppression-migration`, `owner-transfer`, `registration`, `remote-name-records-migration`, `schema-compatibility`, `ses-feedback-migration`, `stable-remote-names-migration`, `staff-problem-reports`, `venue-service-migration` (all `.test.ts`), `fixtures/allowance-schema.ts`, and `packages/translation/test/result-storage-upgrade.test.ts`;
  - `billing-migration.test.ts:59`: 85 becomes 86;
  - append `'130_live_relay_grants.sql'` to the name lists in `passkey-provider-migration.test.ts`, `relay-worker.test.ts:381` and `migration-history.test.ts` (there `slice(-10)` becomes `slice(-11)`);
  - `schema-compatibility.test.ts:70`: `hasReleaseMigrationCount('129')` is now `false` and `('130')` is `true`.
- [ ] **Step 6:** Run `REG` on those files plus `billing-allowance-upgrade-recovery.test.ts`, then `node scripts/test-postgres.mjs exec pnpm --dir packages/translation exec node --test test/result-storage-upgrade.test.ts`. Expected: no failures.
- [ ] **Step 7:** Commit: `Let the database hold a live restaurant's email permission`.

**Upgrade and rollback.** The migration only widens a rule; no row changes (ran). An older release refuses the upgraded database with `schema_incompatible` (ran), so a rollback build must contain migration 130. Never delete the ledger row (`docs/database-recovery.md`, "Do not try to repair compatibility").

### Task 2: record a live restaurant's emails without a price plan

**Files:** Modify `packages/registration/src/billing-allowances.ts`; test `packages/registration/test/billing-allowances.test.ts`.

**Consumes:** Task 1. **Produces:**
- `reserveAllowance(client, input, options?: {liveMail?: true})` and `lockAllowanceScope(client, input, options?: {allowMissingBusiness?: true; liveMail?: true})`
- `publishLiveMailAllowance(client: PoolClient): Promise<void>`

- [ ] **Step 1:** Write failing tests with that file's `fixture()`:
  - "a live restaurant's email is recorded without a billing row": add a live restaurant with an installation under a new legal business of `f.scope.organisationId` (`f.production`'s business has a billing row). After `publishLiveMailAllowance`, `reserveAllowance` with `service: 'transactional_email'` and `{liveMail: true}` returns `state: 'held'`, `revision: 1`, and `billing_businesses` still has no row for that business;
  - "live email opens no other service": the same call for `address_lookup` is refused with `allowance_exhausted` (its number is 0);
  - "live email admits no practice restaurant": `{liveMail: true}` for `f.venues[0]` is refused with `allowance_scope_not_found`;
  - "live and practice emails are counted apart": publish `TEST_ALLOWANCES` (2 a month) and insert a `relay_grants` row with `environment='production'` for `f.production`'s installation. For one account, two live and two practice emails are accepted, live first; a third of each is `allowance_exhausted`;
  - "publishing the live number twice, or after another version, changes nothing".
- [ ] **Step 2:** Run `REG test/billing-allowances.test.ts`. Expected: the new tests fail.
- [ ] **Step 3:** Implement.
  - With `liveMail`, `lockAllowanceScope` asks for `environment='production'` and accepts a missing billing row. Every other call keeps `environment='test'`. Pass the option from the caller; do not infer it from the service. The existing check "allowance admission rejects malformed units and production scope before writing" catches the inferred version (ran).
  - In `reserveAllowance`, `accountScope` is false with `liveMail`, so live counts by restaurant. When `accountScope` is true and the service is `transactional_email`, the `used` query gains (ran: 3 rows, 1 counted):

```sql
AND NOT EXISTS (SELECT 1 FROM relay_grants g
 WHERE g.installation_id=r.installation_id AND g.environment='production')
```

  - Move the body of `AllowanceConfigStore.publish` into a function that takes a client, and call it from both places.
  - Keep unchanged the three lines that the nightly check in `scripts/allowance-traffic-guard-probes.mjs` looks for word for word: the `allowance-account:` lock, the `is_owner FOR SHARE` membership read, and `saved.binding!==input.binding`.
  - `publishLiveMailAllowance` takes the same lock and does nothing if any version exists. Otherwise it publishes revision 1, effective `2026-01-01`, with `transactional_email` at `9223372036854775807` for all three levels and every other number `'0'`.
- [ ] **Step 4:** Run the file again, plus `test/address-lookup-admission.test.ts`. Expected: no failures.
- [ ] **Step 5:** Commit: `Record a live restaurant's emails without a price plan`.

### Task 3: the owner's agreement

**Files:** Modify `packages/registration/src/relay-grants.ts`; test `packages/registration/test/relay-grants.test.ts`.

**Consumes:** Task 2. **Produces:**
- `export const liveConsentVersion='live-2026-12-25'`, with a comment: change it whenever the live words in `apps/portal/src/locale.ts` change
- `currentConsentVersion(environment: string, practice: string): string`, which gives `liveConsentVersion` for `'production'` and `practice` otherwise
- `previewAfterSetup` returns `pilotEndsAt` only for practice
- `completedBox(environment='test')` in the test file, which also sets the restaurant's row and the lease

**Who may replace a live permission.** Only the restaurant's current owner, signed in, on the revision the page showed.

| The permission was given by | Live | Practice (unchanged) |
|---|---|---|
| The same owner | Unchanged agreement and address: the same permission comes back. Otherwise a new revision | The same |
| Somebody else | Replaced, with a new revision | `grant_conflict` on this page until the pilot date |

A second owner whose agreement still holds cannot exist: the database allows one owner per organisation (ran: a second is refused by `organisation_single_owner`), and `authority` holds that owner's row until the approval is saved. So a permission from somebody else is always from a former owner, and the code needs no further question. Another key, restaurant or organisation still answers `grant_conflict`; no code changes these for an existing box (searched).

- [ ] **Step 1:** Write failing tests, with the store in its default plan mode and no `setupExpiresAt`:
  - "a live owner approves once, without an end date": the preview has no `pilotEndsAt` and names `liveConsentVersion`; approval returns `expiresAt: '9999-12-31T23:59:59.999Z'`; the same approval again, on revision 1, returns the same permission;
  - "live and practice agree to their own version": live with practice's version and practice with live's are both refused with `invalid_input`; nothing is written;
  - "a newer agreement replaces a live one": with the saved `consent_version` set to `'live-old'`, approving returns revision 2;
  - "a new owner replaces the permission of a former live owner": after `is_owner` moves from `account` to `otherAccount` in the database, `otherSession` approves on revision 1 and gets revision 2 with its own `account_id`; the former owner gets `grant_unavailable`;
  - "a live restaurant cannot have a second owner": making `otherAccount` an owner beside `account` is refused with `organisation_single_owner`;
  - "a live permission for another key, restaurant or organisation stays": `grant_conflict`, by the cases of "post-setup approval leaves a live grant for a different identity in place";
  - "Demo, the operator tool and setup consent stay closed for live": `grant_unavailable`.
- [ ] **Step 2:** Run `REG test/relay-grants.test.ts`. Expected: the live approvals fail with `relay_disabled`. The second owner and the closed ways in are refused already; they guard Step 3.
- [ ] **Step 3:** Implement.
  - `authority`: read `environment` with the first query, accept `'test'` and `'production'`, and refuse if it differs once the row is locked. For live, lock the business rows first, as with `allowances`, lock the restaurant's row `FOR NO KEY UPDATE`, and return `paidMail: true`.
  - `approve` and `issueSetup`: directly after `authority`, refuse `environment!=='test'` with `grant_unavailable`.
  - `#afterSetupAuthority`: require `setupExpiresAt` and its date only for practice. Return `currentConsentVersion(installation.environment, config.consentVersion)` as `consentVersion`.
  - `approveAfterSetup`: before the transaction, refuse a version that is neither of the two; inside it, one that is not this restaurant's. For live, leave `account_id` out of the `grant_conflict` comparison, but return the existing permission only if `account_id` is the same. Store the 9999 date in both date columns and call `publishLiveMailAllowance` in the same transaction.
- [ ] **Step 4:** Run `REG test/relay-grants.test.ts test/installations.test.ts test/relay-control.test.ts`. Expected: no failures.
- [ ] **Step 5:** Commit: `Let a live restaurant's owner permit all its email`.

### Task 4: each live email is accepted and recorded

**Files:** Modify `packages/registration/src/relay-grants.ts` (`reserve`); test `packages/registration/test/relay-grants.test.ts`.

**Consumes:** Tasks 2 and 3.

- [ ] **Step 1:** Write failing tests, in the default plan mode:
  - "every kind of a live restaurant is accepted and recorded": a `'paid-submit'` and a `'free-submit'` reservation each leave one `spent` record; the same message again is a replay with no second record;
  - "a live restaurant's emails arriving together are all accepted": 40 `'paid-submit'` reservations with `Promise.all`, all fulfilled;
  - "live staff emails and practice's number are apart": the account's policy allows 3. Ten live `'free-submit'` are accepted, then three of `secondInstallation` (practice, same owner), whose fourth is `allowance_exhausted`; an eleventh live one is still accepted;
  - "an old agreement or a replaced permission sends nothing": `grant_unavailable` with `consent_version='live-old'`, and for revision 1 after a new owner agreed;
  - "practice in the ordinary plan mode still sends only the free kinds": `'free-submit'` accepted, `'paid-submit'` refused with `grant_unavailable`.
- [ ] **Step 2:** Run `REG test/relay-grants.test.ts`. Expected: the live tests fail with `grant_unavailable`.
- [ ] **Step 3:** Implement, with `live = installation.environment==='production'`.
  - Compare the agreement with `currentConsentVersion(installation.environment, config.consentVersion)`.
  - Write and check the record when `#allowances` is set **or** `live`, passing `{liveMail: true}` for live.
  - Skip the check against `policy.units` when `paid` **or** `live`. For practice, the count becomes (ran: 3 rows, 1 counted):

```sql
SELECT count(*) FROM relay_reservations r JOIN relay_grants g ON g.id=r.grant_id
 WHERE r.account_id=$1 AND r.period_start=$2 AND g.environment='test'
 AND NOT (to_jsonb(r) @> '{"paid":true}')
```

- [ ] **Step 4:** Run `REG test/relay-grants.test.ts test/billing-allowance-relay.test.ts test/relay-control.test.ts`. Expected: no failures.
- [ ] **Step 5:** Commit: `Accept and record every email of a live restaurant`.

### Task 5: what the box says and is told

**Files:** Modify `packages/registration/src/relay-grants.ts` (`readRelayConfiguration`), `packages/registration/src/test-relay-origin.ts`, `packages/registration/src/installations.ts`, `packages/account-http/src/installations.ts`, `packages/account-http/src/app.ts:316`; test `packages/registration/test/installations.test.ts`, `packages/account-http/test/{staff-email,installations}.test.ts`.

**Consumes:** Task 3. **Produces:**
- `readRelayConfiguration(client, installationId, paidRelay?, paidLevel?, consentVersion?: string)`, where `consentVersion` is practice's, and absent means that the sending service is not configured
- `InstallationStore`'s last constructor argument `relay?: {consentVersion: string; approval: boolean}`
- `canonicalOrigin` exported from `test-relay-origin.ts`

- [ ] **Step 1:** Write failing tests and update the three changed checks listed for this task below.
  - `registration/test/installations.test.ts`, live box: `https://waitron.local:3000` and `https://192.168.1.2:3000` are accepted; `https://caja.example.com` is read as no address stated and gives no `staffEmailApproval`; `http://caja.local` and `https://caja.example.com/x` are refused with `invalid_proof`. Practice still refuses the public address.
  - The same file, "a live permission reads off when it no longer holds": `enabled: false` with the same `id` after each of: a saved `consent_version` of `'live-old'`, no `relay` argument, the owner no longer an owner, the account disabled, its address unverified. After each is undone: `enabled: true, paid: true, collectionMail: true`. A practice version other than the saved one turns off practice, not live.
  - `staff-email.test.ts`, live box in the ordinary plan mode: `staffEmailApproval: true` with a private address and no pilot date; preview, approve, then the box's next question returns the permission; with `production: true` the flag is absent and approval answers `403 relay_disabled`.
- [ ] **Step 2:** Run the three files. Expected: the new and changed checks fail, live ones with `401` or `invalid_proof`.
- [ ] **Step 3:** Implement.
  - `readBody`: for live, a private address is kept, any other canonical `https` address becomes `{servicesVersion: 2}`, and everything else is refused.
  - `readRelayConfiguration`: drop `v.environment='test'` and the joins on account, credentials and membership. `enabled` becomes (ran for the three losses):

```sql
(g.enabled AND g.revoked_at IS NULL AND NOT c.stopped AND EXISTS (
 SELECT 1 FROM cloud_accounts a
 JOIN cloud_credentials k ON k.account_id=a.id AND k.email_verified_at IS NOT NULL
 JOIN organisation_memberships m ON m.account_id=a.id AND m.organisation_id=v.organisation_id AND m.is_owner
 WHERE a.id=g.account_id AND a.disabled_at IS NULL)) AS enabled
```

  - Also select `v.environment`, `g.consent_version` and always `origin_verified`. Then, in the code, live also needs `consentVersion` to be present and the saved version to equal `liveConsentVersion`; practice needs the saved version to equal `consentVersion` when one is passed.
  - Set `paid` and `collectionMail` for live when enabled, verified and recordable (`hasPaidAllowance`). Leave `consent` and `sender` out for live: pull request 2 owns the name and reply address.
  - `app.ts`: `approval` is `!config.production` and the same `testOrigin` comparison as `staffEmailPilot`; `consentVersion` is passed whenever `options.relay?.grants` is set. For live, `staffEmailApproval` follows `approval`, not the pilot date.
- [ ] **Step 4:** Run `REG test/installations.test.ts test/relay-grants.test.ts test/billing-allowance-relay.test.ts` and `HTTP test/staff-email.test.ts test/installations.test.ts test/setup-email-consent.test.ts`. Expected: no failures.
- [ ] **Step 5:** Commit: `Tell a live box whether Cloud sends its email`.

### Task 6: which address a link uses

**Files:** Modify `packages/registration/src/{relay-payload,relay-messages,relay-smtp,relay-grants}.ts`; test `packages/account-http/test/relay-paid-capture.test.ts`, `packages/registration/test/installations.test.ts`, `deploy/test-cloud/free-services-relay.test.mjs`.

**Produces:**
- optional field `dashboardOrigin: string` on version 1 `invitation` (code form) and `email_change`, checked with `canonicalOrigin`
- `relayLinkOrigin(body: RelayBody): string | undefined`
- `linkOrigin?: string` in the encrypted content
- `remoteLinks: true` on an enabled permission, practice and live

- [ ] **Step 1:** In `relay-paid-capture.test.ts`, let `collection()`'s `place` also insert the box's `remote_access` row in `installation_services`, `state='ready'`, with a `staffHostname`. Write failing tests with its practice restaurant:
  - "a link opens the remote Dashboard only when the box asks": an invitation, a change of address and a daily report show the permission's address by default, and `https://<staffHostname>` when asked;
  - "a link follows the name the box was given": the two names differ, in both directions. With the assigned name in the configuration and a custom one in `remote_hostnames.hostname`, the assigned one is accepted and the custom one refused; then the reverse;
  - "a link to any other address is refused": `400 invalid_message`, with no record and no queued row, for another restaurant's `staffHostname`, the restaurant's own **public** name, its own `staffHostname` with a port or a path, and its own `staffHostname` once the service is `unconfigured`;
  - "a queued email keeps the link it was accepted with": change `staffHostname` before the worker runs.
- [ ] **Step 2:** Run `HTTP test/relay-paid-capture.test.ts`. Expected: every case that asks for the remote address fails with `400`.
- [ ] **Step 3:** Implement.
  - `relayLinkOrigin` returns the address a message asks for: `dashboardOrigin`, or the origin of `salesUrl`, `hoursUrl` or `backupsUrl`. An unreadable address is `invalid_message`.
  - On arrival, accept the permission's own address, or `https://` plus the name from this query, for the box that signed (ran); otherwise `invalid_message`. Then run the two existing link checks against the accepted address.

```sql
SELECT configuration->>'staffHostname' AS hostname FROM installation_services
 WHERE installation_id=$1 AND service='remote_access' AND state<>'unconfigured'
```

  - Store it as `linkOrigin` only when it is the remote one. Keep `managementOrigin` as it is: the check before sending compares it (`relay-worker.ts:191-199`). The template uses `linkOrigin`, or else `managementOrigin`.
- [ ] **Step 4:** Update the changed checks for `remoteLinks` (below). Run `HTTP test/relay-paid-capture.test.ts test/relay-messages.test.ts test/setup-email-consent.test.ts`, `REG test/installations.test.ts test/relay-worker.test.ts`, and `node scripts/test-postgres.mjs exec node --test deploy/test-cloud/free-services-relay.test.mjs`. Expected: no failures.
- [ ] **Step 5:** Commit: `Let an email link to the restaurant's own remote Dashboard`.

### Task 7: a live restaurant from its box to the inbox

**Files:** Create `packages/registration/test/fixtures/live-relay.ts`, `packages/account-http/test/relay-live.test.ts`; modify both `venue()` fixtures (`registration/test/fixtures/relay-worker.ts`, `account-http/test/fixtures/relay.ts`) and `packages/registration/src/relay-messages.ts`.

**Produces:** `makeLive(pool, venueId, grantId)`, and a last argument `live=false` on both `venue()` fixtures that calls it and signs the lease for `production`.

- [ ] **Step 1:** Write `makeLive`: set `environment='production'` on the restaurant and its permission, `consent_version` to `liveConsentVersion` and both permission dates to the 9999 date, then call `publishLiveMailAllowance`. The HTTP fixture runs on `http://localhost`, which the approval check refuses, so it cannot use the real approval; Task 5 covers that path. Move `deliver` from `collection()` into `account-http/test/fixtures/relay.ts`, with the plan mode as an argument.
- [ ] **Step 2:** Write `relay-live.test.ts`, sending with `RelayWorker` to Mailpit, all for a live restaurant with no price plan:
  - an invoice, a daily report and "order ready" are accepted, delivered, and each leaves one record;
  - an invitation shows the permission's address, and `https://<staffHostname>` when asked;
  - the old `token` form is refused with `400 invalid_message`, no record and no queued row; practice's is still accepted;
  - practice's permission used by the live box, and the reverse: `403 grant_unavailable`;
  - the same signed message sent twice: `202` then `200`, one record.
- [ ] **Step 3:** Run `HTTP test/relay-live.test.ts`. Expected: only the `token` case fails; the others prove Tasks 2 to 6 together.
- [ ] **Step 4:** In `RelayMessages.execute`, refuse a new `token` message from a live restaurant with `invalid_message`.
- [ ] **Step 5:** Run `HTTP test/relay-live.test.ts test/relay-messages.test.ts test/relay-paid-capture.test.ts` and `REG test/relay-worker.test.ts`. Expected: no failures.
- [ ] **Step 6:** Commit: `Refuse a secret in a live restaurant's email link`.

### Task 8: a live invoice leaves through Amazon

**Files:** Modify `packages/registration/src/relay-worker.ts:191`, `:202`; test `packages/registration/test/ses-smtp-settlement.test.ts`.

**Consumes:** Task 7's fixture.

- [ ] **Step 1:** Write the failing test "a live invoice leaves through the Amazon sender", with `venue(undefined, true)`, `invoice()` and the offline `tlsSmtp` server, in the default plan mode with no trial scope: one message received, row `accepted`. Add: a live restaurant outside a worker's trial scope never reaches that server.
- [ ] **Step 2:** Run `REG test/ses-smtp-settlement.test.ts`. Expected: 0 received, row `failed / refused`.
- [ ] **Step 3:** Read `environment` with the permission at `:191`, and let `production` count beside `#allowPaidSes` at `:202`. The trial scope still applies.
- [ ] **Step 4:** Run the file again, plus `test/relay-worker.test.ts`. Expected: no failures.
- [ ] **Step 5:** Commit: `Send a live restaurant's invoices through Amazon`.

### Task 9: the approval page for a live restaurant

**Files:** Modify `apps/portal/src/api.ts:19,61`, `staff-email-screen.ts`, `locale.ts`; test `apps/portal/test/staff-email-browser.test.ts`.

- [ ] **Step 1:** Write the failing scenario `live`: the preview has no `pilotEndsAt`; the page shows the live words, no date and no "Test"; approval shows the live success line. Keep the other scenarios.
- [ ] **Step 2:** Run `pnpm --dir apps/portal build && pnpm --dir apps/portal exec node --test test/staff-email-browser.test.ts`. Expected: `live` fails.
- [ ] **Step 3:** Make `pilotEndsAt` optional in the type and the reply check (absent or a valid date). When it is absent, hide the date line, skip the pilot check and use:

| Use | English | Spanish |
|---|---|---|
| Description, first sentence (approved) | Waitron Cloud sends this restaurant's emails, unless it has its own mail server. | Waitron Cloud envía los correos de este restaurante, salvo que tenga su propio servidor de correo. |
| Description, second sentence (the watcher's rule of 25 December) | Cloud's emails are in Spanish or English. | Los correos de Cloud están en español o en inglés. |
| Tick box | I agree to Waitron Cloud sending this restaurant's emails, including invoices and messages to guests. | Acepto que Waitron Cloud envíe los correos de este restaurante, incluidas las facturas y los mensajes a los clientes. |

  These are the same for a practice restaurant (lane P's first read, and the watcher, 25 December 23:33):

| Use | English | Spanish |
|---|---|---|
| Title | Email through Waitron Cloud | Correo a través de Waitron Cloud |
| Button | Enable Cloud email | Activar el correo en Cloud |
| Done, under the restaurant's name | Cloud email is on. Go back to System → Email on your box. | El correo en Cloud está activado. Vuelve a Sistema → Correo en tu servidor. |
| Refused: `relay_disabled`, or the pilot has ended | Cloud email is not available. | El correo en Cloud no está disponible. |
| Refused: `grant_unavailable` | This account does not own this restaurant, or its box is not connected to Waitron Cloud. | Esta cuenta no es la titular de este restaurante, o su servidor no está conectado a Waitron Cloud. |
| Refused: `forbidden`, `origin_unverified`, `invalid_input`, `grant_conflict`, an expired link or none | This page is no longer valid. | Esta página ya no es válida. |
| Any other failure while loading | Request unsuccessful, please try again. | No se ha podido completar la solicitud. Vuelve a intentarlo. |
| Any other failure after the press | We could not confirm the approval. | No hemos podido confirmar la aprobación. |

  A refusal is the red error line: above the button while the form shows, otherwise on a row of its own. Nobody live has agreed yet, so `live-2026-12-25` stays.
- [ ] **Step 4:** Run the test again. Then look at the page: English and Spanish, light and dark, 390 and 1280 wide. The words, except the first sentence, are proposed: show them with the pictures before landing.
- [ ] **Step 5:** Commit: `Show a live restaurant what it agrees to`.

### Task 10: contract, notes and checks

- [ ] **Step 1:** `docs/transactional-email-relay-contract.md`:
  - "Authority belongs…": replace "Production has no private-LAN exception" with the live rule, and say that a live permission has no end date;
  - "Discover the grant…": when `enabled: false` is returned (now also for a lost owner, a disabled account, an unverified address and an old agreement) and when `grant: null` is, plus `remoteLinks`;
  - "Enable staff email after setup": the live case, its own agreement version, and that a new owner may agree in place of a former one;
  - the class table: `dashboardOrigin`, and `token` refused for live;
  - "Daily reports and invoices", `salesUrl`: `https://` plus the box's own `configuration.staffHostname` is also accepted;
  - "Upgrade and check paid mail": an older worker cannot open an email with a remote link and ends it as `payload_unavailable`, so follow the existing drain and same-release steps;
  - "Use the disabled grant core locally": "Only installations whose stored environment is `test` qualify" now holds for `approve` only.
- [ ] **Step 2:** `docs/waitron-integration-contract.md`, "Seeing the service" and the passage at `:372`: a live box may state its private address; point to the contract for the rest.
- [ ] **Step 3:** `packages/registration/README.md`, "Monthly allowances in test fixtures": live email is recorded without these options, and counted apart from practice. `docs/backlog.md` (the free and paid split) and `docs/backlog/{free-services,venue-email}.md`: the owner's answer of 25 December, what is now built, and that everything stays off until pull request 2 and the owner's switch. `docs/cloud-data-processing-register.md` needs no change: no new data, recipient or keeping time.
  `scripts/ci-package-readers.mjs` needs no new identifier: none of the files this plan changes has an entry of its own there (checked).
- [ ] **Step 4:** Run `pnpm typecheck`, then `REG 'test/*.test.ts'` once (about 50 minutes at two at a time; ran).
- [ ] **Step 5:** Commit, then open the pull request with "Changed test checks" copied from below.

### Changed test checks

| Check | Now | After | Why | Task |
|---|---|---|---|---|
| `registration/test/installations.test.ts:198`: disabled account, unverified address, lost owner | `grant: null` | `enabled: false` with the permission's `id`. The other cases stay `null` | Row 7, and departure 4. Sending is refused exactly as before | 5 |
| `registration/test/installations.test.ts:312`, first refusal | A live box's private address: `invalid_proof` | Accepted. A live permission through `approve` stays refused | Row 5 | 5 |
| `account-http/test/installations.test.ts:79-81`: a replaced practice box states its private address after Go live | `401 invalid_proof` | `403 {error: 'revoked', wentLive: true}` | Row 5 makes that question valid for a live restaurant, so the box gets the answer it already gets without an address (`:83`). It is given nothing: its signature is checked first, and the forged request stays `401` (reader) | 5 |
| `registration/test/installations.test.ts:77`, `:101`, `:121`; `deploy/test-cloud/free-services-relay.test.mjs:165`, `:227` | An enabled permission without `remoteLinks` | With `remoteLinks: true` | The announcement | 6 |
| The pinned migration lists of Task 1 | 130 | 131 | One more migration | 1 |
| `apps/portal/test/staff-email-browser.test.ts:12`: live tick box words | I agree that Waitron Cloud sends this restaurant's emails. | I agree to Waitron Cloud sending this restaurant's emails, including invoices and messages to guests. | Change 3 (lane P's read, watcher 25 Dec 23:33) | 9 |
| `apps/portal/test/staff-email-browser.test.ts:58`: the button | Live: "Send emails with Waitron Cloud"; practice: "Enable Cloud staff email" | Both: "Enable Cloud email" | Change 2 (lane P's read, watcher 25 Dec 23:33) | 9 |
| `apps/portal/test/staff-email-browser.test.ts:73`: practice, done | Status line contains "Cloud staff email is on" | Status line is exactly "Cloud email is on. Go back to System → Email on your box." | Change 4 (lane P's read, watcher 25 Dec 23:33) | 9 |
| `apps/portal/test/staff-email-browser.test.ts:76`: live, done | "Waitron Cloud now sends this restaurant's emails." | The same done line as practice | Change 4 (lane P's read, watcher 25 Dec 23:33) | 9 |
| `apps/portal/test/staff-email-browser.test.ts:82`: `session-changed` (`forbidden`) | Status line contains "Sign in as the venue owner" | Error line is exactly "This page is no longer valid." | Changes 5 and 6 (lane P's read, watcher 25 Dec 23:33) | 9 |
| `apps/portal/test/staff-email-browser.test.ts:86`: `account-changed` | Status line contains "Open this page again from your box" | Error line is exactly "This page is no longer valid." | Changes 5 and 6 (lane P's read, watcher 25 Dec 23:33) | 9 |
| `apps/portal/test/staff-email-browser.test.ts:91`: `expired` | Status line contains "Open this page again from your box" | Error line is exactly "This page is no longer valid.", in the button's row | Changes 5 and 6 (lane P's read, watcher 25 Dec 23:33) | 9 |
| `apps/portal/test/staff-email-browser.test.ts:94`: `pilot-ended` (`relay_disabled`) | "Set up your mail server on the box" anywhere | Error line is exactly "Cloud email is not available." | Changes 5 and 6 (lane P's read, watcher 25 Dec 23:33) | 9 |
| `apps/portal/test/staff-email-browser.test.ts:95`: `sign-in` (no link left) | "Open this page again from your box" anywhere | Error line is exactly "This page is no longer valid." | Changes 5 and 6 (lane P's read, watcher 25 Dec 23:33) | 9 |
| `apps/portal/test/staff-email-browser.test.ts:95`: `bad-date` (an answer the page cannot read) | "Open this page again from your box" anywhere | Error line is exactly "Request unsuccessful, please try again." | Changes 5 and 6: any other failure while loading (lane P's read, watcher 25 Dec 23:33) | 9 |

The portal's line numbers are those before the change.

The reader ran the whole `account-http` suite against a trial (1,587 tests): only `:79-81` changed.

## 5. Old and new versions together

| Box | Cloud | What happens |
|---|---|---|
| Today's, practice | New | It ignores `remoteLinks` (ran), sends no new field and keeps linking to its own address. It now records "off" when the owner is lost or the agreement is old |
| Today's, live | New | No change: the box refuses Cloud email itself (read) |
| New, practice | Today's | It sees no `remoteLinks`, so it must not send `dashboardOrigin` or a remote link: today's Cloud refuses both (read) |
| New, live | Today's | Its address is refused with `401`. The box's pull request must show this as "not available" |

**Release order:** Cloud first, then the box. Within Cloud, the account service and the email worker go to the same release with an empty queue, as the contract already says.

## 6. What can really go wrong

| Case | Result | Where it is tested |
|---|---|---|
| The live agreement's wording changes | `liveConsentVersion` changes with it. Live boxes are told off and sending is refused until the owner agrees again on the same page. Practice and setup notice nothing | Tasks 3 to 5 |
| The person is no longer an owner | An accepted ownership transfer already ends the permission (`owner-transfer.ts:94`; read), so the new owner can agree. After a repair by hand, the new owner replaces the old permission. Until then: off and refused | Tasks 3 to 5 |
| The box is replaced | The old box is refused, since its connection is ended (`authority`; read). The new box needs its own agreement, which pull request 3 adds to its approval | Existing: "replacement cannot inherit the old grant or reset the account allowance" (`relay-grants.test.ts`) |
| Practice's permission used by the live box | `403 grant_unavailable` (ran) | Task 7 |
| One account has a live and a practice restaurant | Live has no real limit; practice keeps its own number | Tasks 2 and 4 |
| Demo | Refused | Task 3 |
| The same message sent twice | One email, one record (ran) | Task 7 |
| Restart between queueing and sending | The address is in the encrypted row, so the email leaves with the link it was accepted with. The permission is checked again first | Task 6 |
| The restaurant's remote name changes after queueing | The email keeps the old link, as **View order** does today | Task 6 |
| The box asks with a name it had before the change | `400 invalid_message`, nothing recorded. The box learns the new name with its next configuration question; its own pull request decides what to do with that email | Task 6 |

Not in this pull request: the pause after returned mail, the "Couldn't deliver" list, the sender's name and reply address, ceilings, cleanup and the production switch (pull request 2). **Pull request 2's command that stops one restaurant must exist before anything is switched on:** a live permission has no end date and, apart from an ownership transfer, only Test Cloud's tool can end one today (`deploy/test-cloud/service-controls.mjs:73`).

## 7. Size

```
Land-check:
product: 150-270
tests: 320-560
files:
- packages/registration/migrations/131_*.sql
- packages/registration/src/{relay-grants,relay-messages,relay-payload,relay-smtp,relay-worker,installations,test-relay-origin,migrate}.ts
- packages/registration/src/billing-allowances.ts
- packages/registration/test/*.test.ts
- packages/registration/test/fixtures/*.ts
- packages/translation/test/result-storage-upgrade.test.ts
- packages/account-http/src/{installations,app}.ts
- packages/account-http/test/*.test.ts
- packages/account-http/test/fixtures/relay.ts
- apps/portal/src/{api,staff-email-screen,locale}.ts
- apps/portal/test/staff-email*.test.ts
- packages/registration/README.md
- deploy/test-cloud/free-services-relay.test.mjs
- docs/transactional-email-relay-contract.md
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/backlog/{free-services,venue-email}.md
```

Both ranges are below the design's (220-420 and 340-620). Two trials of the server part added 119 and 97 lines, before the separate counts, live's own version and the new owner's agreement. The file list is longer than the design's: fixtures, one translation test, one Test Cloud test, the README and the backlog.

## 8. Practice on production Cloud

A practice restaurant on production Cloud will send every email too, by the same rule as live: decided on 25 December, and built in pull request 2.
