# One permission covers every email of a live restaurant: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A live restaurant's owner agrees once, and Cloud then accepts and sends every kind of email its box asks for, with no price plan.

**Architecture:** The permission row that practice restaurants use today (`relay_grants`) may also belong to a live restaurant. The restaurant's own `environment` decides which rules apply, so there is no new setting. Two messages gain an optional field for the Dashboard address to print.

**Tech stack:** TypeScript on Node 26 (`node --test`), PostgreSQL with hand-written SQL migrations, Hono, Lit.

**Spec:** the D779 design of 25 December 2026, section 8, pull request 1 (kept in lane O's ledger folder, outside this repository). The owner approved its page one on 25 December 2026.

**How claims are marked.** "Ran" = run on 25 December on a throwaway copy of head `301c8e1e0` with a trial version of this change and a throwaway PostgreSQL and Mailpit. "Read" = read in the code only.

## Global constraints

- Nothing opens in production. This pull request adds no setting, starts no service and contacts no provider.
- Practice keeps its rules, except the two answers listed under "Changed test checks". Demo stays refused.
- Fixed Cloud wording only. No price plan, no billing row and no real limit for a live restaurant.
- Never edit a landed migration. Sign off every commit (`git commit -s`).
- One test run at a time, `--test-concurrency=2` at most. Read the `# tests` and `# fail` counts.

## Review focus

1. Two emails of one live restaurant arriving together: both must be accepted (Task 3).
2. A live box asking for a link to another restaurant's remote address: refused, nothing recorded (Task 5).
3. A live invoice reaching the last step before Amazon: it must leave (Task 6).
4. Our sending service switched off after a restaurant agreed: the box is told `enabled: false` (Task 3).
5. A practice restaurant with its pilot date passed: still no permission, never the live end date (Task 3).

---

## 1. Reuse search

Searched in `packages`, `apps`, `deploy`, `scripts` and `docs` of this repository: `relay_grants`, `RelayGrantStore`, `readRelayConfiguration`, `privateManagementOrigin`, `canonicalOrigin`, `managementOrigin`, `remote_hostnames`, `reserveAllowance`, `lockAllowanceScope`, `AllowanceConfigStore`, `billing_allowance_versions`, `collectionMail`, `migrationNames`, `migrationRelease`, `staffEmailApproval`, `pilotEndsAt`, `emailRelay`.

| Job | What exists | Use |
|---|---|---|
| Give a permission | `approveAfterSetup`, `previewAfterSetup` (`relay-grants.ts:247-273`), page `/account/staff-email` | Extended to live |
| Give a permission by operator tool | `approve` (`relay-grants.ts:180`) | Not used: it proves a public address. It keeps refusing live |
| Give a permission during setup | `issueSetup` (`relay-grants.ts:275`) | Not touched: pull request 3 |
| Tell the box about it | `readRelayConfiguration` (`relay-grants.ts:55`) | Extended |
| End it | `revoke` (`:306`), and an accepted ownership transfer (`owner-transfer.ts:94`) | As is |
| Check it on arrival and before sending | `authority` and `reserve` (`:111`, `:320`) | Extended |
| Which addresses a box may state | `privateManagementOrigin` (`test-relay-origin.ts`) | As is. `canonicalOrigin` moves there from `relay-grants.ts` so `installations.ts` can use it |
| Check a link | `relayNoticeLink`, `relayDailyReportLink` (`relay-payload.ts:101-115`) | As is, given the accepted address |
| Look up a restaurant's own remote name | The **View order** query (`relay-messages.ts:113`) | Same query with `kind='staff'` |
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
4. **`enabled: false` only works with an end date in the future.** The box throws away an answer whose date has passed, and also `grant: null`, and goes on believing email is on (ran, with the box's own `readCloudEmailGrant`). Today a lost owner or a disabled account answers `null`; only an old agreement answers "on". This plan answers `enabled: false` for all of them. A practice permission whose pilot date passed still answers `null`; the box's own pull request should treat that as off.
5. **"No end date" is stored as 31 December 9999**, because the columns cannot be empty and the box needs a future date. PostgreSQL, Cloud and the box's reader all take it (ran). The approval page shows no date.
6. **The approval page needs its own words for live.** Today's title and tick box say "staff email" and "test", which would be untrue.

## 4. Tasks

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

**Produces:**
- `reserveAllowance(client, input, options?: {liveMail: true})` and `lockAllowanceScope(client, input, options?: {allowMissingBusiness?: true; liveMail?: true})`
- `publishLiveMailAllowance(client: PoolClient): Promise<void>`

- [ ] **Step 1:** Write failing tests, using that file's `fixture()` and its live restaurant `f.production`:
  - "a live restaurant's email is recorded without a billing row": after `publishLiveMailAllowance`, `reserveAllowance` with `service: 'transactional_email'` and `{liveMail: true}` returns `state: 'held'`, `revision: 1`, and `billing_businesses` has no row for that business;
  - "live email opens no other service": the same call for `address_lookup` is refused with `allowance_exhausted` (its number is 0);
  - "publishing the live number twice, or after another version, changes nothing".
- [ ] **Step 2:** Run `REG test/billing-allowances.test.ts`. Expected: the new tests fail.
- [ ] **Step 3:** Implement.
  - With `liveMail` and a restaurant whose `environment` is `production`, `lockAllowanceScope` accepts that environment and a missing billing row. Every other call keeps `environment='test'`. Pass the option from the caller; do not infer it from the service. The existing check "allowance admission rejects malformed units and production scope before writing" catches the inferred version (ran).
  - Move the body of `AllowanceConfigStore.publish` into a function that takes a client, and call it from both places.
  - Keep unchanged the three lines that the nightly check in `scripts/allowance-traffic-guard-probes.mjs` looks for word for word: the `allowance-account:` lock, the `is_owner FOR SHARE` membership read, and `saved.binding!==input.binding`. The trial kept all three (ran).
  - `publishLiveMailAllowance` takes the same lock and does nothing if any version exists. Otherwise it publishes revision 1, effective `2026-01-01`, with `transactional_email` at `9223372036854775807` for all three levels and every other number `'0'`.
- [ ] **Step 4:** Run the file again, plus `test/address-lookup-admission.test.ts`. Expected: no failures.
- [ ] **Step 5:** Commit: `Record a live restaurant's emails without a price plan`.

### Task 3: the permission itself

**Files:** Modify `packages/registration/src/relay-grants.ts`, `packages/registration/src/test-relay-origin.ts`; test `packages/registration/test/relay-grants.test.ts`, `packages/registration/test/installations.test.ts`.

**Consumes:** Task 2. **Produces:**
- `readRelayConfiguration(client, installationId, paidRelay?, paidLevel?, consentVersion?: string)`
- `previewAfterSetup` returns `pilotEndsAt` only for practice
- `canonicalOrigin` exported from `test-relay-origin.ts`

- [ ] **Step 1:** Give `completedBox()` an `environment` argument (default `'test'`) that also sets the restaurant's row and the lease. Write failing tests, with the store in its default plan mode and no `setupExpiresAt`:
  - "a live owner approves once and every kind is allowed": the preview has no `pilotEndsAt`; approval returns `expiresAt: '9999-12-31T23:59:59.999Z'`; a `'paid-submit'` and a `'free-submit'` reservation each leave one `spent` record;
  - "a live restaurant's emails arriving together are all accepted": 40 `'paid-submit'` reservations with `Promise.all`, all fulfilled;
  - "a live permission reads off when it no longer holds": `enabled: false` with the same `id` after each of: a different `consentVersion`, no `consentVersion` (the service is not configured), the owner no longer an owner, the account disabled. After each is undone: `enabled: true, paid: true, collectionMail: true`;
  - "a newer agreement replaces a live one": approving with version `v2` returns revision 2;
  - "practice in the ordinary plan mode still sends only the free kinds": `'free-submit'` accepted, `'paid-submit'` refused with `grant_unavailable`;
  - "a live Demo and a live permission by the operator tool are refused": `grant_unavailable`.
- [ ] **Step 2:** Run `REG test/relay-grants.test.ts`. Expected: the live tests fail with `relay_disabled` or `grant_unavailable`.
- [ ] **Step 3:** Implement.
  - `authority`: read `environment` with the first query and refuse if it differs once the row is locked. For live, lock the business rows first, as the allowance path does, lock the restaurant's row `FOR NO KEY UPDATE`, and return `paidMail: true`.
  - `approve`: refuse a live restaurant. `#afterSetupAuthority`: require `setupExpiresAt` only for practice. `approveAfterSetup`: for live, store the 9999 date in both date columns and call `publishLiveMailAllowance` in the same transaction.
  - `reserve`: write and check the record when `#allowances` is set **or** the restaurant is live, passing `{liveMail: true}` for live.
  - `readRelayConfiguration`: turn the joins on account, credentials and membership into part of `enabled`, so a lost one answers `enabled: false`. Compare the agreement with `COALESCE(g.consent_version=$2::text, v.environment='test')`; a bare `OR` gives `null`, which the box rejects (ran). Set `paid` and `collectionMail` for live when enabled, verified and recordable. Leave `consent` and `sender` out for live: pull request 2 owns the name and reply address.
- [ ] **Step 4:** Update the changed check in `installations.test.ts:198` (below). Run `REG test/relay-grants.test.ts test/installations.test.ts test/billing-allowance-relay.test.ts test/relay-control.test.ts`. Expected: only `installations.test.ts:312` may still differ, and it belongs to Task 4.
- [ ] **Step 5:** Commit: `Let a live restaurant's owner permit all its email`.

### Task 4: the box's signed question

**Files:** Modify `packages/registration/src/installations.ts`, `packages/account-http/src/installations.ts`, `packages/account-http/src/app.ts:316`; test `packages/registration/test/installations.test.ts`, `packages/account-http/test/staff-email.test.ts`.

**Consumes:** Task 3. **Produces:** `InstallationStore`'s last constructor argument `relay?: {consentVersion: string; approval: boolean}`.

- [ ] **Step 1:** Write failing tests.
  - `installations.test.ts`, live box: `https://waitron.local:3000` and `https://192.168.1.2:3000` are accepted; `https://caja.example.com` is read as no address stated and gives no `staffEmailApproval`; `http://caja.local` and `https://caja.example.com/x` are refused with `invalid_proof`. Practice still refuses the public address.
  - `staff-email.test.ts`, live box in the ordinary plan mode: `staffEmailApproval: true` with a private address and no pilot date; preview, approve, then the box's next question returns the permission; with `production: true` the flag is absent and approval answers `403 relay_disabled`.
- [ ] **Step 2:** Run both files. Expected: the live cases fail with `401`.
- [ ] **Step 3:** Implement. For live, a private address is kept, any other canonical `https` address becomes `{servicesVersion: 2}`, and everything else is refused. Pass `consentVersion` into `readRelayConfiguration`. In `app.ts`, `approval` is `!config.production` and the same `testOrigin` comparison as `staffEmailPilot`; `consentVersion` is passed whenever the service is configured.
- [ ] **Step 4:** Update the changed check at `installations.test.ts:312` (below). Run `REG test/installations.test.ts` and `HTTP test/staff-email.test.ts test/installations.test.ts test/setup-email-consent.test.ts`. Expected: no failures.
- [ ] **Step 5:** Commit: `Accept a live box's own address when it asks about email`.

### Task 5: which address a link uses

**Files:** Modify `packages/registration/src/relay-payload.ts`, `relay-messages.ts`, `relay-smtp.ts`, `relay-grants.ts`; create `packages/registration/test/fixtures/live-relay.ts`; modify both `venue()` fixtures; create `packages/account-http/test/relay-live.test.ts`; modify `installations.test.ts`, `deploy/test-cloud/free-services-relay.test.mjs`.

**Produces:**
- optional field `dashboardOrigin: string` on version 1 `invitation` (code form) and `email_change`
- `relayLinkOrigin(body: RelayBody): string | undefined`
- `linkOrigin?: string` in the encrypted content
- `remoteLinks: true` on an enabled permission, practice and live
- `venue(..., live)` in both fixtures, through one helper `makeLive(pool, venueId, grantId)`

- [ ] **Step 1:** Write `makeLive`: set `environment='production'` on the restaurant and its permission, set both permission dates to the 9999 date, and call `publishLiveMailAllowance`. The HTTP fixture runs on `http://localhost`, which the approval check refuses, so it cannot use the real approval. Task 4 covers that path.
- [ ] **Step 2:** Write failing tests in `relay-live.test.ts`, sending with `RelayWorker` to Mailpit, all for a live restaurant with no price plan:
  - an invoice, a daily report and "order ready" are accepted, delivered, and each leaves one record;
  - an invitation shows the permission's address with no `dashboardOrigin`, and `https://<own staff name>` when asked; the same for a change of address and the daily report's link;
  - `400 invalid_message`, with no record and no queued row, for: another restaurant's staff name, its own **public** name, its own staff name with a port or a path, and the old `token` form;
  - practice's permission used by the live box: `403 grant_unavailable`;
  - the same signed message sent twice: `202` then `200`, one record;
  - practice: the `token` form is still accepted, and its own staff name is accepted.
- [ ] **Step 3:** Run `HTTP test/relay-live.test.ts`. Expected: the link and `token` cases fail.
- [ ] **Step 4:** Implement.
  - `relayLinkOrigin` returns the address a message asks for: `dashboardOrigin`, or the origin of `salesUrl`, `hoursUrl` or `backupsUrl`.
  - On arrival, accept the permission's own address, or `https://` plus this restaurant's `remote_hostnames` row with `kind='staff'`; otherwise `invalid_message`. Then run the two existing link checks against the accepted address.
  - Store it as `linkOrigin` only when it is the remote one. Keep `managementOrigin` as it is: the check before sending compares it (`relay-worker.ts:191-199`). The template uses `linkOrigin`, or else `managementOrigin`.
  - Refuse a new `token` message from a live restaurant.
- [ ] **Step 5:** Update the changed checks for `remoteLinks` (below). Run `HTTP test/relay-live.test.ts test/relay-messages.test.ts test/relay-paid-capture.test.ts test/setup-email-consent.test.ts`, `REG test/installations.test.ts test/relay-worker.test.ts`, and `node scripts/test-postgres.mjs exec node --test deploy/test-cloud/free-services-relay.test.mjs`. Expected: no failures.
- [ ] **Step 6:** Commit: `Let an email link to the restaurant's own remote Dashboard`.

### Task 6: a live invoice leaves through Amazon

**Files:** Modify `packages/registration/src/relay-worker.ts:191`, `:202`; test `packages/registration/test/ses-smtp-settlement.test.ts`.

- [ ] **Step 1:** Write the failing test "a live invoice leaves through the Amazon sender", with `venue(undefined, true)`, `invoice()` and the offline `tlsSmtp` server, in the default plan mode with no trial scope: one message received, row `accepted`. Add: a live restaurant outside a worker's trial scope never reaches that server.
- [ ] **Step 2:** Run `REG test/ses-smtp-settlement.test.ts`. Expected: 0 received, row `failed / refused`.
- [ ] **Step 3:** Read `environment` with the permission at `:191`, and let `production` count beside `#allowPaidSes` at `:202`. The trial scope still applies.
- [ ] **Step 4:** Run the file again, plus `test/relay-worker.test.ts`. Expected: no failures.
- [ ] **Step 5:** Commit: `Send a live restaurant's invoices through Amazon`.

### Task 7: the approval page for a live restaurant

**Files:** Modify `apps/portal/src/api.ts:19,61`, `staff-email-screen.ts`, `locale.ts`; test `apps/portal/test/staff-email-browser.test.ts`.

- [ ] **Step 1:** Write the failing scenario `live`: the preview has no `pilotEndsAt`; the page shows the live words, no date and no "Test"; approval shows the live success line. Keep the other scenarios.
- [ ] **Step 2:** Run `pnpm --dir apps/portal build && pnpm --dir apps/portal exec node --test test/staff-email-browser.test.ts`. Expected: `live` fails.
- [ ] **Step 3:** Make `pilotEndsAt` optional in the type and the reply check (absent or a valid date). When it is absent, hide the date line, skip the pilot check and use:

| Use | English | Spanish |
|---|---|---|
| Description, first sentence (approved) | Waitron Cloud sends this restaurant's emails, unless it has its own mail server. | Waitron Cloud envía los correos de este restaurante, salvo que tenga su propio servidor de correo. |
| Description, second sentence (the watcher's rule of 25 December) | Cloud's emails are in Spanish or English. | Los correos de Cloud están en español o en inglés. |
| Tick box | I agree that Waitron Cloud sends this restaurant's emails. | Acepto que Waitron Cloud envíe los correos de este restaurante. |
| Button | Send emails with Waitron Cloud | Enviar los correos con Waitron Cloud |
| Done | Waitron Cloud now sends this restaurant's emails. | Waitron Cloud ya envía los correos de este restaurante. |

  The page's own title comes from `accountPages` before Cloud has answered, so it stays as it is.
- [ ] **Step 4:** Run the test again. Then look at the page: English and Spanish, light and dark, 390 and 1280 wide. The words, except the first sentence, are proposed: show them with the pictures before landing.
- [ ] **Step 5:** Commit: `Show a live restaurant what it agrees to`.

### Task 8: contract, notes and checks

- [ ] **Step 1:** `docs/transactional-email-relay-contract.md`:
  - "Authority belongs…": replace "Production has no private-LAN exception" with the live rule, and say that a live permission has no end date;
  - "Discover the grant…": when `enabled: false` is returned and when `grant: null` is, plus `remoteLinks`;
  - "Enable staff email after setup": the live case;
  - the class table: `dashboardOrigin`, and `token` refused for live;
  - "Daily reports and invoices", `salesUrl`: the remote name is also accepted;
  - "Upgrade and check paid mail": an older worker cannot open an email with a remote link and ends it as `payload_unavailable`, so follow the existing drain and same-release steps;
  - "Use the disabled grant core locally": "Only installations whose stored environment is `test` qualify" now holds for `approve` only.
- [ ] **Step 2:** `docs/waitron-integration-contract.md`, "Seeing the service" and the passage at `:372`: a live box may state its private address; point to the contract for the rest.
- [ ] **Step 3:** `packages/registration/README.md`, "Monthly allowances in test fixtures": live email is recorded without these options. `docs/backlog.md` (the free and paid split) and `docs/backlog/{free-services,venue-email}.md`: the owner's answer of 25 December, what is now built, and that everything stays off until pull request 2 and the owner's switch. `docs/cloud-data-processing-register.md` needs no change: no new data, recipient or keeping time.
  `scripts/ci-package-readers.mjs` needs no new identifier: none of the files this plan changes has an entry of its own there (checked).
- [ ] **Step 4:** Run `pnpm typecheck`, then `REG 'test/*.test.ts'` once (about 50 minutes at two at a time; ran).
- [ ] **Step 5:** Commit, then open the pull request with "Changed test checks" copied from below.

### Changed test checks

| Check | Now | Why |
|---|---|---|
| `installations.test.ts:198`, disabled account, unverified address, lost ownership | `enabled: false` with the permission's `id`, instead of `grant: null`. The other cases stay `null` | Row 7. Sending is refused exactly as before |
| `installations.test.ts:312`, first refusal | A live box's private address is accepted. A live permission through `approve` stays refused | Row 5 |
| `installations.test.ts:77`, `:101`, `:105`; `free-services-relay.test.mjs:165`, `:227` | The enabled permission also carries `remoteLinks: true` | The announcement |
| The pinned migration lists of Task 1 | One more migration | Migration 130 |

The first three `installations.test.ts` rows and the migration lists were found by running. The two in `free-services-relay.test.mjs` were found by reading. The wider `account-http` suite was **not** run against the trial, so Task 5 may find another exact comparison there; treat one as a `remoteLinks` change only if that field is the sole difference.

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
| The agreement's wording changes | The box is told off; sending is refused; the owner agrees again on the same page | Task 3 |
| The person is no longer an owner | An accepted ownership transfer already ends the permission (`owner-transfer.ts:94`; read), so the new owner can agree. Until then: off and refused | Task 3 |
| The box is replaced | The old box is refused, since its connection is ended (`authority`; read). The new box needs its own agreement, which pull request 3 adds to its approval | Existing: "replacement cannot inherit the old grant or reset the account allowance" (`relay-grants.test.ts`) |
| Practice's permission used by the live box | `403 grant_unavailable` (ran) | Task 5 |
| Demo | Refused | Task 3 |
| The same message sent twice | One email, one record (ran) | Task 5 |
| Restart between queueing and sending | The address is in the encrypted row, so the email leaves with the link it was accepted with. The permission is checked again first | Task 5: the worker is built after the messages are queued |
| The restaurant's remote name changes after queueing | The email keeps the old link, as **View order** does today | None: known limit |

Not in this pull request: the pause after returned mail, the "Couldn't deliver" list, the sender's name and reply address, ceilings, cleanup and the production switch (pull request 2). Free kinds still count against the permission's own number until then.

## 7. Size

```
Land-check:
product: 130-240
tests: 260-460
files:
- packages/registration/migrations/130_*.sql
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

Both ranges are below the design's (220-420 and 340-620). The trial's server code added 119 lines, without the migration and the portal. The file list is longer than the design's: fixtures, one translation test, one Test Cloud test, the README and the backlog.

## 8. One question

**On production Cloud, may a practice restaurant also send invoices, reports and "order ready"?** With this plan it cannot: only staff emails and warnings are allowed there without a price plan (ran). A restaurant trying Waitron before Go live would then see those emails refused, although page one says Cloud sends every email. *Recommended: yes, in pull request 2 with the switch, by the same rule as live. This plan leaves practice as it is, as the design says.*
