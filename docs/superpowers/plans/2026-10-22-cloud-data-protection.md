# Cloud data protection implementation plan

> **For agentic workers:** Execute inline/native using `superpowers:executing-plans` after separate build authority. No automatic per-task agents. Read the approved spec alongside this roadmap; do not implement from this publication alone.

**Goal:** Build Cloud's country, access, return and deletion controls without changing application fiscal authority or enabling unqualified services.

**Architecture:** Start with a SQL-free outbound AI refusal boundary and synthetic local proof. Then add the service register, country policy, durable venue decisions and narrowly scoped adapters in separately landable slices. Keep outside-call intent and uncertain outcomes in PostgreSQL; Waitron remains responsible for application stop, capture, restore and activation.

**Tech stack:** Node >=26, TypeScript, pnpm 9.15.0, Node's test runner, PostgreSQL 18 disposable test fixtures; existing S3/STS adapters. AWS KMS integration is new work, not an existing interface.

**Spec:** [D101](../specs/2026-10-22-cloud-data-protection-design.md), approved from PR283, `9701cd2359d69f0a3e8960b761754cf492aac745`, on 2026-10-22 around 08:30 **for build planning only**. O1 is answered. The reviewed roadmap landed in PR286. On 2026-10-22 around 12:25, the owner approved the roadmap and authorised slice 1 only. Slice 1 implements its local refusal boundary. On 2026-10-23 around 08:15, the owner authorised local slices 2–5: SQL-free slices 2/3 first, then 4/5 in order using an actually available migration slot. Slices 6–12 remain unauthorised. Slice 2 publishes the [register](../../cloud-data-processing-register.md) and [draft annexes](../../cloud-processing-annexes.md); later runtime controls remain unbuilt. All legal/provider/shared-contract and enablement gates remain.

## Global constraints and stop boundaries

- One venue approval keeps support access open for **at most 24 hours**, shorter where practical; extension requires fresh approval. It is a maximum, not a default entitlement.
- Spain venue data, logs and KMS keys stay in `eu-south-2`; the extra encrypted backup destination is **Paris `eu-west-3`**, subject to service, contract and recovery qualification. No automatic runtime failover, key replication or Spain-outage recovery promise.
- AI outbound stays disabled until a separate privacy-reviewed eligibility rule, positive/refusal examples, documented limits and owner acceptance, plus supplier/location qualification. Neither detection, venue review, `store: false` nor D101 approval satisfies that gate.
- Exit states are `active`, `exit preparing`, `read-only until deadline`, `purging`, `purged`. Deadline is fixed once at effective service end plus **90 × 24 hours**, using the database UTC clock. Earlier verified deletion supersedes the ordinary recovery period once return is proved and the exception review is complete. The [24 November decision](../specs/2026-10-22-cloud-data-protection-design.md#6-make-cancellation-return-and-deletion-one-recorded-instruction) closes venue access on day 90, requires destruction of eligible copies by day 120 and seals unreturned data. Since the owner’s answer of 25 December 2026 in the same section, backups go by day 120 without proof of return.
- Preserve immutable fiscal rows, existing security assertions, cold-recovery scope, Waitron authority and D88's isolation/fencing/A951 gates. Never use cancellation, restore or cleanup to roll back a ledger.
- D79 migration 043 landed in PR307; PR6 landed in PR308 with its scoped follow-up PR309. PR7 final local integration/release qualification remains incomplete. Reconcile Lane G P3/P4/C39 and all current migration reservations before allocating any new schema work. Allocate no number in this roadmap. SQL-free slices 1–3 do not reserve or apply a migration. Every later schema change uses the next actually available slot only after driver reconciliation.
- All six D101 section 10 lawyer questions remain open, including support instructions, Cloud-purpose roles, supplier process, billing/security exceptions, shared-backup expiry and KMS deletion waiting. Legal periods or permissions are not inferred here.
- No provider calls/resources, spending, deployment, contracts, cross-repository edits or customer enablement are authorised. Shared/Waitron agreements remain deferred prerequisites, not APIs to invent. D102/D104 hands-on work waits until **3 November**. D103's first C39 monitoring design is approved for planning only; release/compute decisions remain separate.
- Plans stay here; campaign queues, instructions and receipts stay outside the repository. The primary driver owns review, finishing and landing. A later executor reads the TDD skill before writing tests or code, observes each expected failure, implements minimally, then verifies. Commits use `git commit -s` and normal hooks; this milestone changes documentation only.

## Actual seams inspected

Inspected tree: `c8b100f877c0c452d12439471514f6e3bbaa6b4b`. These are source receipts, **not executed runtime proof**. Paths below are relative to the repository; new interfaces in slices are proposals explicitly introduced by that slice.

| Existing seam | Reuse and limitation |
| --- | --- |
| `packages/translation/src/openai-client.ts:2–4,56` | `ModelCall`, `ModelReply`, `ModelClient.respond(call, signal?)`; `createOpenAiClient({apiKey,baseUrl?,timeoutMs?,maxResponseBytes?})` sends the actual request. No privacy gate exists here. |
| `packages/translation/src/batch-runner.ts:10,41` | `runPass` invokes `respond` on every retry; `translateBatch(job,batch,client,hooks,signal)` runs low-effort first pass and medium-effort review. Preserve usage, retry, cap, abort and fallback assertions. |
| `packages/translation/src/worker-cli.ts:33`; `quality/trial.ts:21` within that package | Both construct the adapter. `quality/original/trial.py` also has `call_openai`, `call_claude`, `call_codex`; `batch_trial.py` calls its OpenAI function. These frozen historical tools are not supported service entry points. Preserve their original bytes; they are verbatim records, not commands to run. |
| `packages/remote-access/src/placement.ts:7,55` | `CellInput` has country/provider/environment but no region/policy revision. `RemoteAccessStore.provision` and `stageMove` are existing placement seams, not hosted-runtime provisioning. |
| `packages/backups/src/catalogue.ts:13,210`; `captures.ts:7`; `storage.ts:24,80` in that package | `MutationFence(client)`, `BackupCatalogue.provision/reserveCapture/publish/verify/cleanupOne`, `CaptureOptions.grant(location,scope)`, `StorageAuthority.grant`. `StorageLocation` is endpoint/bucket/region; none carries a country-policy revision today. `ObjectStore.remove(key)` is not version/multipart/all-copy erasure. |
| `packages/backups/src/managed-streams.ts:14,33` | `ManagedStreamAuthority.provision/read/reader?`, `ManagedStreamFence(client)` and `ManagedStreamConfiguration.configurationRevision`. No producer retirement acknowledgement or all-copy delete interface. |
| `packages/registration/src/support-grants.ts:10,85,131` | `SupportGrantStore.approve/revoke/authorize` has empty default action/eligibility lists and database-callback checks. It lacks a 24-hour maximum and external-operation cancellation. |
| `packages/registration/src/security-audit.ts:6,70`; `packages/account-http/src/security-audit.ts:10` | Fixed audit event schema, owner paging and `/api/account/security-audit/read` exist. They do not record every command, refusal, decrypt and uncertain stop. |
| `packages/backups/src/keys.ts:2,20`; `key-operations.ts:183` | `BackupKeys` separates recovery/stream keys; `BackupKeyVault(master).create/open` is synchronous local encryption. `inspectManagedKeyDependencies(pool,options)` is a read-only dependency report, not KMS custody or permission to retire keys. |
| `packages/backups/src/recovery.ts:168`; `recovery-request.ts:26` | Existing `BackupRecovery` and `RecoveryRequests` handle recovery authorisation, not a full exit download or Waitron stop proof. `cancellation.ts:3` only recognises an aborted backup operation. |
| `packages/registration/src/relay-worker.ts:55`; `email-delivery.ts:1`; `history-cleanup.ts:6` | Relay claim/handoff/settlement and SMTP delivery context have existing uncertainty/cancellation semantics. Transient history cleanup is not service exit or all-copy purge. |
| `packages/account-http/src/diagnostics.ts`; `docs/incident-response.md`; `docs/documentation-ownership.md` | Reuse bounded customer diagnostics and the D104 incident handoff; Cloud owns managed-service controls, Waitron owns application data tools and fiscal behaviour. |

## Review focus

Each case has a named assertion in the owning slice, in addition to the full section 8 matrix below.

1. A caller sets a regional URL, a global default or a fake enable flag: AI still sends zero requests, including review/retry and maintained trial tools (slice 1). Frozen experiments remain preserved and outside supported execution.
2. A policy or lifecycle revision changes while credentials are being issued: no stale credential, placement or object becomes visible; reconcile any already issued authority (slices 4–5, 9).
3. Revocation arrives during streaming/decrypt or after an external command was accepted: stop new release, show pending cancellation, reconcile the accepted effect without replay (slices 6–7).
4. Delete/resubscribe races the exact UTC deadline across restart or a lost provider reply: one durable outcome, no deadline extension or resurrection (slices 4, 9–10).
5. The freshest backup is unverified, its old key remains needed, or an extra-region/shared copy survives: show truthful recovery/deletion status; preserve dependencies and other venues (slices 7–10).

## Verification and delivery rule

Run commands from repository root unless a `--dir` is given. `node scripts/test-postgres.mjs exec ...` creates disposable local PostgreSQL/Mailpit containers and cleans only its own containers. Docker is a local test prerequisite, not provider authority. Run the named focused command first red, then green; a missing import fails initially only until the test can reach the intended behavioural assertion. Keep failure evidence for the assertion itself before implementation.

Each slice ends with its focused tests, typecheck for code changes, and updated relevant docs/backlog. During implementation, run the focused behavioural tests and relevant type checks. CI owns mandatory full package and dependent-package suites under the owner's 2026-10-18 rule; broader local suites are for investigating failures or changed behaviour, not a routine pre-push requirement. Run the normal push hook once, then require green CI on the exact head and inspect every job and test count before landing. No implementation or provider tests were run to write this plan.

## Slice 1: Deny outbound AI, retain synthetic local proof (SQL-free)

**Authority update, 2026-10-22:** the owner approved this roadmap and authorised
slice 1 initially. The owner later authorised local slices 2–5 on 2026-10-23.
The implementation keeps production requests denied; synthetic loopback proof does
not close privacy, supplier or release gates. Every slice retains its prerequisites;
slices 6–12 still need separate build authority.

**Landable result:** No production AI request can leave through supported Cloud service or maintained trial entry points. Local fake-provider tests still exercise the real parsing, billing, retry and cancellation transport. No migration, production SQL change, policy allow rule, personal-data detector, new HTTP status, or supplier enablement.

**Files:** Modify `packages/translation/src/openai-client.ts`, `src/index.ts`, `src/worker-cli.ts`, `quality/trial.ts`, `README.md` within that package; `.env.example`, `compose.yaml`, `deploy/local-stack/runtime.mjs`, `deploy/local-stack/runtime.test.mjs`, `scripts/test-waitron-translation.mjs`. Create `packages/translation/test/outbound-disabled.test.ts`. Extend `test/openai-client.test.ts`, `test/batch-runner.test.ts`, `test/worker-cli.test.ts`, `test/no-names-in-logs.test.ts`, `test/local-stack-runtime.test.ts`, `quality/trial.test.ts` within that package. Migrate adapter construction in `test/worker.test.ts`, `test/retention.test.ts`, `test/worker-retention-admission.test.ts` to the local factory; preserve their assertions. Update `docs/backlog.md` only to record actual local implementation after it exists.

**Proposed interfaces and exact behaviour:**

- Retain `ModelClient`, `ModelCall`, `ModelReply` and `createOpenAiClient` signature. Its `respond` always rejects with existing `new ProviderError('refused')`, which is non-retryable, before serialising input, resolving a host or fetching. The ordinary worker may settle existing jobs as refused; it must never report translated success or charge tokens for that refusal. No environment variable or base URL changes that rule. No secrets/text in error, stack or logs.
- Add `createLoopbackOpenAiClient(options: {apiKey:string;baseUrl:string;timeoutMs?:number;maxResponseBytes?:number}): ModelClient` and export it from `src/index.ts`. Move existing HTTP transport into a private factory, reachable only after strict local validation. Accept only HTTP with literal hostname `127.0.0.1`, an explicit port and optional path; reject credentials, query, fragment, alternate numeric spellings, `localhost`, remote hosts and HTTPS. Validate the raw authority as well as parsed URL so URL normalisation cannot turn another spelling into permission. Redirects remain refused.
- Local proof requires explicit `CLOUD_TRANSLATION_LOCAL_PROOF=1` **and** that strict loopback URL. Worker CLI and TypeScript quality trial select the local factory only with both; the flag alone with a default/remote URL fails before work or output. Production construction remains the denied factory. Forward this opt-in only through the local Compose translation service and translation-role allowlist in `deploy/local-stack/runtime.mjs`. Its launcher builds a fresh child environment, so Compose forwarding alone is insufficient. Other roles must omit it; leave test-cloud translation unavailable. The proof script/tests use synthetic keys and data. This is a local test transport, not content eligibility or a production switch.
- Keep job outcome mapping through existing `ProviderError('refused')` and `provider_unavailable`; no persisted enum or migration. A denied first pass cannot reach review; every attempted direct review/retry call through the production adapter is also denied. Preserve the existing fake-client batch tests rather than weakening retry/fallback expectations.
- Preserve the original experiment scripts, tests and owner grades byte for byte. The earlier translation plan, Task 20, keeps these as verbatim records that are **not run**. Historical provider functions remain callable; this slice does not claim to disable them. Supported code uses the maintained TypeScript scorer/trial and must not import or dispatch archived Python experiments. Inventory all imports/callers and compare every preserved asset against the pinned baseline. Any supported caller reaching a frozen provider function blocks slice completion. Do not execute archived run commands. Reuse needs separate privacy eligibility and owner trial authority; no silent rewrite or alternate service path.

- [ ] **1. Write red adapter tests.** In `outbound-disabled.test.ts`, mock `globalThis.fetch` to count and fail if called, without making network requests. `production_denies_every_call` checks both efforts, repeated calls, omitted/global/regional/loopback base URLs, synthetic API keys and attempted enable flags: every result is non-retryable `refused`, count is 0, and error/log output excludes `Marta 600123456, sin frutos secos`, house style and key. `loopback_requires_exact_authority` rejects all noncanonical cases above; a valid fake server receives the unchanged request and cannot redirect outside it. Include clean `Croquetas`: clean text is still denied.
- [ ] **2. Run red.** `pnpm --dir packages/translation exec node --test test/outbound-disabled.test.ts`. Existing production adapter must fail the zero-fetch/refusal assertion; restore mocks after each case. Do not call a real endpoint to establish failure.
- [ ] **3. Implement the two factory boundaries.** Keep response limits, token accounting, timeout, redirect refusal, fixed errors and `store:false` in the private transport; add no allow rule. Run the command above green, then migrate existing fake-server tests to the explicit local factory.
- [ ] **4. Write and observe red entry-point tests before wiring callers.** `worker-cli.test.ts`: denied jobs have zero provider requests, no success/usage and bounded existing failure reason; consent, cleanup and lease guards still hold. `batch-runner.test.ts`: production adapter yields `provider_unavailable`, no waits/spend and no review; direct repeated medium calls are denied too. Local transport still covers first/review, provider retries and abort. `quality/trial.test.ts`: explicit local proof runs existing assertions; default/global/regional URLs or flag-only cannot create a successful trial or make a request. Maintained scorer tests require zero key lookups, network calls or provider subprocesses. Preserve byte-digest checks for the complete frozen experiment/grade inventory and existing offline-normalisation assertions. Runtime tests require that the translation child alone receives the explicit proof flag with its synthetic loopback URL/key, while other roles and test-cloud receive no proof enablement.
- [ ] **5. Wire only local proof opt-ins.** Adjust CLI/trial, Compose forwarding, test construction and proof script as specified. Extend local-stack test with the opt-in while retaining migration-digest refusal. Explain disabled AI and synthetic-only proof in the package README and example environment comments; do not present local proof as a privacy approval.
- [ ] **6. Verify green.** `pnpm --dir packages/translation exec node --test test/outbound-disabled.test.ts test/openai-client.test.ts test/batch-runner.test.ts test/no-names-in-logs.test.ts quality/trial.test.ts`; `node scripts/test-postgres.mjs exec pnpm --dir packages/translation exec node --test --test-timeout=30000 test/worker-cli.test.ts test/worker.test.ts test/retention.test.ts test/worker-retention-admission.test.ts`; `pnpm typecheck`. Run `node --test deploy/local-stack/runtime.test.mjs` and the packaged local-stack test for the changed Compose/launcher path; retain exact child-environment and migration-digest refusal assertions. Full translation and consumer suites remain mandatory in current-head CI under the delivery rule. Inspect `rg -n 'fetch\(|urlopen|subprocess.run|createOpenAiClient|createLoopbackOpenAiClient' packages/translation scripts/test-waitron-translation.mjs` for unguarded callers; inspection supplements the tests.

**Stop:** Land the disabled local boundary only after separate build authority. Do not enable AI, run a paid quality trial, add migrations or rewrite application menu fields.

## Slice 2: Service/supplier register and agreement annexes (documentation only)

**Files:** Create `docs/cloud-data-processing-register.md`, `docs/cloud-processing-annexes.md`; link from `docs/documentation-ownership.md` and `docs/backlog.md`. Keep the application map in A980 section 2 and contractual proposals in D101; do not duplicate application columns or rewrite legal quotations.

**Interfaces:** Give every service-flow entry a stable ID used by slice 3's `serviceId` and `evidenceId`. Record Cloud account/contact/membership, authentication, email queue/metadata, support/audit, usage/billing, gateway/security, incidents and exports separately from hosted s/c/d payloads. Each entry names purpose, proposed role, subjects/A980 categories, recipients/access, retention authority/cutoff and status. Supplier records distinguish storage, memory processing, logs/telemetry, backups/keys, support access and global metadata; name exact service/account/entities, access countries, onward chain, agreement/transfer evidence, version and review date. Unknown values are explicitly unqualified, never guessed.

- [ ] Fill the five annex groups from spec section 3: parties/instructions, subject/duration/people, security/assistance, onward processing, return/deletion/evidence. Include authorised approvers, objection hold, proposed 30-day supplier-change notice subject to legal review, audits and truthful unbuilt controls. No advertising/training reuse.
- [ ] Check a Spain backup, Cloud reset email, venue email, support read and AI call can each be traced to one purpose and named evidence or an explicit block. AWS/SES/OpenAI are selected/actual only as in the spec; Anthropic/Google stay candidates. Reuse adviser confirmation P8 from the 6 November English list for replacement remote transport, product repair, venue support and Cloud-own security roles; ask once. Carry **all six** lawyer questions with links and open status; do not answer them here.
- [ ] Check relative links and `git diff --check`; primary-driver/legal review supplies documentary acceptance. No code test or supplier access is needed to publish unqualified entries.

**Stop:** No signatures, provider qualification or new retention exception. This documentation can land independently of runtime slices.

## Slice 3: Pure versioned country decisions (SQL-free)

**Local implementation:** [Country decisions](../../country-policy.md) now match exact trusted qualified records. The frozen Spain default has no qualified flows. All 73 focused cases pass, including production AI refusal with zero loopback requests; deliberate guard checks and finishing receipts are retained by the driver. No placement integration or persisted binding is implemented.

The Norway/UK/Switzerland cases prove exclusion from the exact qualified list,
not a geography classifier. The AI case checks that the independent slice 1
refusal remains; it does not implement a country-to-adapter integration.

**Files:** Create `packages/registration/src/country-policy.ts`, `test/country-policy.test.ts`; export from `src/index.ts`. No new country-pack package or database column.

**Proposed interfaces:** `CountryPolicy` has `country:string`, `revision:number`, `homeRegion:string`, `backupRegions:readonly string[]` and `flows` as a readonly array. Each flow has `serviceId:string`, `supplierId:string`, `accountId:string`, `endpoint:string`, `dataClasses:readonly string[]`, `regions:readonly string[]`, `evidenceId:string`, `qualified:boolean`. `FlowRequest` carries `country:string`, `policyRevision:number`, `serviceId:string`, `supplierId:string`, `accountId:string`, `dataClass:string`, `endpoint:string`, `region:string`; match exact canonical qualified destinations, never an arbitrary URL with a matching region label. `decideCountryFlow(policy:CountryPolicy|undefined, request:FlowRequest): {allowed:true;policyRevision:number;evidenceId:string}|{allowed:false;reason:'unknown_policy'|'stale_policy'|'unqualified_flow'|'destination_denied'}` is pure and never grants credentials. Production defaults contain no qualified flow. Spain's intended home/backup values are fixed above; absence of qualification keeps them unusable.

- [x] Write tests for unknown country, stale revision, unspecified/wrong-account/wrong-supplier endpoint, EU versus EEA confusion (Norway/UK/Switzerland refused), Spain logs/keys home-only, conditional Paris backup and a separately qualified EU SES fixture. An approved non-Spain fixture can use its own home; there is no universal Spain gate. AI stays blocked by slice 1 even if a fixture's country decision allows a region.
- [x] Run `pnpm --dir packages/registration exec node --test test/country-policy.test.ts` red, implement the pure decisions, then run green and `pnpm typecheck`. Fixtures labelled qualified are test inputs, not provider evidence.

**Stop:** No placement integration, persisted policy bindings, migration or automatic fallback. This slice can land without D79 resolution or legal/provider answers.

## Slice 4: Durable venue lifecycle journal, disabled

**Prerequisites:** Slices 1–3 and the owner's local slice 4 build authority. Build on current main. If another migration lands first, rebase and regenerate this slice's unlanded migration at the next number; a shared filename is not a reason to wait. This slice supplies persistence, not the effects or a cancellation route.

**Files:** Create `packages/registration/src/data-lifecycle.ts`, `test/data-lifecycle.test.ts`, `test/data-lifecycle-restart.test.ts`, export from `src/index.ts`; add a newly allocated migration under `packages/registration/migrations/` and include it through existing `src/migrate.ts`. Do not edit historical migration files.

**Proposed interfaces:** `LifecycleRef={venueId:string;revision:number}`. `LifecycleState` is exactly the five states above. `LifecycleStore.request({venueId,operationId,expectedRevision,kind:'cancel'|'delete'|'resubscribe'|'export',fingerprint,effectiveEndAt?}):Promise<LifecycleRef>` serializes on the venue. `claim(ref,operationId):Promise<{claimRevision:number}|null>`, `recordEffect(ref,operationId,claimRevision,{effectId,requestFingerprint,phase:'intent'|'uncertain'|'confirmed'|'refused',resourceReference?:string}):Promise<void>` and `read(venueId:string):Promise<LifecycleView>` retain state/times/operations/effects for later slices. `LifecycleView` exposes `ref:LifecycleRef`, `state:LifecycleState`, `requestedAt:string`, `effectiveEndAt:string|null`, `deadlineAt:string|null` and the recorded operations/effects; timestamps are canonical UTC ISO strings. Export `LifecycleRef`, `LifecycleState` and `LifecycleView` for consumers. Recheck the active claim revision under the same venue/operation lock on every effect mutation; lifecycle revision alone cannot distinguish a replaced worker. Persist tombstones after purge without payloads. Same ID/changed fingerprint conflicts. Every effect records intent before the outside call and observation afterward; uncertain effects require status lookup before retry. Never hold a database transaction across a provider call.

- [x] Write red tests `fixed_utc_deadline_survives_retry_restart`, `two_claimants_one_outcome`, `changed_input_conflicts`, `stale_completion_refused`, `purging_blocks_resubscribe`, `lost_reply_requires_lookup`. Include leap/daylight-saving transitions, exact deadline equality, process death between each intent/call/observation boundary and cross-venue refusal. Reclaim at the same lifecycle revision and resume the old claimant: its effect completion must fail while the new claim succeeds. Deadline belongs to effective end, not request receipt or latest retry.
- [x] Implement minimum schema/store and run `node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test test/data-lifecycle.test.ts test/data-lifecycle-restart.test.ts` red then green, plus migration upgrade/digest checks by extending `test/schema-compatibility.test.ts` for applied-digest refusal and previous-schema upgrade, and run that file plus `pnpm typecheck`. No destructive deletion worker yet.

**Stop:** No live service stop, purge, export link or customer route. A durable local state machine can land independently while effects remain disabled.

The [implemented journal](../../data-lifecycle-journal.md) uses the sibling workers'
60-second database lease. Operation IDs are scoped to a venue, matching the compound
journal keys; this internal store does not authenticate its caller. New requests invalidate old claims; a current claim may
reconcile a historical operation without rewriting its original request result.
Resubscription records intent only, preserving state and clocks until a later
adapter proves retained data and activation authority. Read-only/purge states are
seeded in tests; this slice supplies no transition that asserts outside effects.

### Slice 4 qualification addendum

The owner approved the bounded upgrade-check extension on 1 November. Preserve
every historical row, fiscal value, SQL digest and version 1–6 receipt check.
Current main has since shipped venue-authority migration 046 and its version 7
proof; retain that original proof too. Regenerate only the unlanded lifecycle
migration as 047 and qualify the actual 044-to-047 pair with receipt version 8.
Require empty new journal tables, interrupted rollback, concurrent/repeated
migration, both pre-upgrade and populated backups, exact restored operations and
effects, fixed UTC deadlines, stale-worker refusal and uncertain-call
reconciliation. Delete or falsify each required receipt fact to check refusal.
The original billing and venue-authority tests execute in their delivered trees;
new journal recovery coverage runs against the clean current candidate. No
customer route, provider call, service stop or destructive operation is enabled.

## Slice 5: Bind placement, credentials and outbound effects to policy

**Execution plan:** [Country flow enforcement](2026-11-04-cloud-country-flow-enforcement.md) records the current consumer inventory, proposed interfaces, local TDD checks and unresolved enablement decisions. This link records planning only; it claims no implementation, qualification, review or acceptance.

**Prerequisites:** Slices 2–4; migration slot resolved. Qualification is required for real flows, never fabricated to make a local test pass.

**Files:** Extend `packages/remote-access/src/placement.ts`, `test/placement.test.ts`; `packages/backups/src/catalogue.ts`, `captures.ts`, `managed-streams.ts`, `storage.ts` and their matching existing tests. Extend `packages/registration/src/country-policy.ts`, create `src/flow-authority.ts`, `test/flow-authority.test.ts`. Integrate policy checks at `src/relay-worker.ts`, `src/email-outbox.ts` and existing relay/email tests in registration. Add policy bindings through a newly allocated migration and normal exports. Hosted placement, log sinks and KMS adapter integration remain behind their later accepted contracts.

**Proposed interface:** Add `CountryPolicy`, `FlowRequest` and `LifecycleRef` exports in their owning slices; consumer packages use the registration export. `authorizeFlow(client:PoolClient, input:FlowRequest & LifecycleRef & {placementRevision:number}):Promise<{policyRevision:number;evidenceId:string}>` reads durable bindings and calls slice 3. Persist country revision with location/cell/job and credential operation. Wrap existing `CaptureOptions.grant` and `ManagedStreamAuthority.provision/reader`; recheck after outside issuance and before returning secrets/publishing. On a changed revision retire the issued grant and record pending/confirmed retirement in slice 4, never release it. Enumerate SDK retries and redirects as outbound attempts, with no unqualified fallback.

- [ ] Write red tests for unknown/stale policy, cell move with wrong region, policy change during STS issuance, credential return after cancellation, publish under an old revision, and no reissue after restart without reconciliation. Assert zero external calls on initial denial and no stale secrets/objects visible after late denial. Existing configuration revision semantics stay intact; trace every producer/consumer before extending them.
- [ ] Pin D102 EU SES as a separate service exception in tests; another approved country's flow is not forced to Spain. Test envelope/telemetry/support access qualification rather than treating an EU bucket as all-purpose evidence. Keep both account and venue mail purpose-specific. No production email config or live delivery.
- [ ] Run focused `country-policy.test.ts flow-authority.test.ts relay-worker.test.ts email-outbox.test.ts` in registration, `placement.test.ts` in remote-access, and `catalogue.test.ts managed-streams.test.ts storage.test.ts` in backups through the disposable wrapper, red then green; `pnpm typecheck`. Current-head CI runs the mandatory package and dependent suites.

**Stop:** No broader D88 placement/isolation contract or provider resource creation. AI remains denied across all passes until a **separate** eligibility implementation plan is accepted; this slice supplies no AI allow switch.

## Slice 6: Every-action support audit, cancellation and emergency route

**Prerequisites:** Slices 2, 4; lawyer question 4 before offering the policy. Land disabled local enforcement before configuring any production action catalogue.

**Files:** Extend `packages/registration/src/support-grants.ts`, `src/security-audit.ts`, their tests and new `src/support-operations.ts`, `test/support-operations.test.ts`; extend `packages/account-http/src/security-audit.ts`, `test/security-audit.test.ts`, `src/server.ts`; create `src/support.ts`, `test/support.test.ts` there. Add `apps/portal/src/support-screen.ts`, `support-controller.ts`, `support-types.ts`, wire `src/app.ts`, `src/main.ts`, `src/screens.ts`, `src/api.ts` and `src/locale.ts`; add browser cases in `packages/ui-smoke/test.mjs`. Schema changes require resolved slots.

**Proposed interfaces:** Retain approval/revoke input contracts. Reject a new expiry beyond database now + 24 hours; never silently extend or edit an existing approval. Add a distinct durable support-operation journal with venue/operator/grant/action/operation IDs, timestamps, fixed refusal/result code and cancellation state; payloads, reason text and secrets do not enter action logs. `AuthenticatedSupportOperator={accountId:string;sessionId:string}` is an internal context constructed only by staff authentication, never from caller-supplied IDs. Recheck that session, current platform eligibility and venue/action/operation binding at every checkpoint. `SupportOperations.run(operator:AuthenticatedSupportOperator, input:Omit<SupportGrantAuthorization,'platformAccountId'>, effect:(context:{signal:AbortSignal;checkpoint:()=>Promise<void>})=>Promise<{outcome:'confirmed'|'uncertain'}>):Promise<{outcome:'confirmed'|'uncertain'|'refused'|'cancellation_pending'}>` checks before every data release/effect and persists audits outside any transaction that might roll back on refusal. `checkpoint` validates current approval and cancellation, not just a cached flag. Use bounded external credentials and acknowledged cancellation; accepted effects reconcile through slice 4.

- [ ] Red tests cover 24-hour boundary/over-limit, shorter grant, fresh approval to extend, wrong venue/action/operator, lost owner eligibility, admin-only bypass, refusal audit persistence, audit failure and revoke/expiry while streaming, queued, decrypting or accepted externally. Assert no new release/effect, visible pending stop until acknowledgement, and no claim that a completed effect was undone.
- [ ] Add a separate `requestEmergency(operator:AuthenticatedSupportOperator,{venueId,incidentId,unableToTradeEvidence,failedContactEvidence,actions,expiresAt,operationId})` entry in `SupportOperations`. Require both facts, recovery-only configured actions and a short bounded expiry no later than the normal 24-hour ceiling. Single on-call owner self-attests; no invented second approver. Red tests refuse either fact alone, missing evidence, forged operator IDs, another authenticated operator replaying an emergency record, fiscal edits and unrestricted shell. Audit durably before access, deny if no durable audit path; revoke after work and persist immediate venue-report delivery attempts until acknowledged.
- [ ] Expose proposed POST `/api/account/support/approve`, `/revoke`, `/read` with existing Origin/CSRF, fresh sensitive authentication and current owner checks; emergency uses a separate internal operator boundary, never a venue-cookie admin shortcut. Portal shows actor, action, expiry, refusals/outcomes and pending cancellation, with a revoke control. Test tenant isolation and paging through existing security-audit surface plus detailed support reads.
- [ ] Run disposable focused registration `support-grants.test.ts security-audit.test.ts support-operations.test.ts`, account-http `security-audit.test.ts support.test.ts`, then `pnpm --dir packages/ui-smoke exec node --test --test-timeout=120000 --test-name-pattern='support' test.mjs` for the new support browser case. Observe failures first, implement, verify green and typecheck. Retain existing account/session/CSRF/audit security tests unchanged in full consumer suites.

**Stop:** No production shell, unrestricted console or general staff decrypt. Actual provider/long-operation cancellation remains unqualified until measured. The portal must display that limitation.

## Slice 7: Machine-scoped key service, separate human paths

**Prerequisites:** Slices 4–6; accepted per-secret custody and applicable A850/`external-vault-archive-v2` contracts before integration. Provider calls require separate authority and qualification.

**Files:** Add `packages/backups/src/key-service.ts`, `src/kms-key-service.ts`, `test/key-service.test.ts`; extend `src/keys.ts`, `key-operations.ts`, `catalogue.ts`, `managed-streams.ts`, `recovery.ts`, `recovery-request.ts`, `worker.ts`, `worker-config.ts`, `captures.ts`, their matching tests and account-server construction. Add SDK dependency only when implementing the adapter; keep synchronous `BackupKeyVault` as a local-test adapter, not a synchronous KMS disguise. Trace all concrete `BackupKeyVault` annotations/callers before replacement.

**Proposed interfaces:** `KeyRequest=LifecycleRef & {operationId:string;artifactId:string;keyVersion:number;purpose:'restore'|'verify'|'export';expiresAt:string}`. `MachineKeyAuthority={installationId:string;venueId:string;operationId:string;artifactId:string;keyVersion:number;purpose:'restore'|'verify';expiresAt:string}` comes only from verified machine authentication, never caller JSON. Async `BackupKeyService.openMachine(request:KeyRequest, authority:MachineKeyAuthority):Promise<BackupKeys>` checks every binding; export is a freshly authenticated owner route from slice 8, not machine authority; `openSupport(request:KeyRequest, operator:AuthenticatedSupportOperator, authorization:Omit<SupportGrantAuthorization,'platformAccountId'>):Promise<BackupKeys>` requires slice 6's normal grant. Derive operator identity from authenticated staff context and recheck current session/eligibility plus venue/action/operation binding; a grant ID cannot authenticate a person. A distinct `openEmergency(request:KeyRequest, operator:AuthenticatedSupportOperator, emergencyOperationId:string):Promise<BackupKeys>` binds the same authenticated/current operator and resolves and validates slice 6's durable emergency record; a stolen emergency ID grants no access, and it never falls back to machine authority. Add `openOwnerExport(request:KeyRequest, authority:{accountId:string;venueId:string;reauthenticatedAt:string}):Promise<BackupKeys>` for slice 8; resolve authority from the current fresh-authentication session, not caller JSON, and recheck it before release. The machine path cannot accept a human principal; staff privileges alone cannot select it. Before and after asynchronous decrypt, and before each plaintext/key release, check current lifecycle state, revision and database UTC deadline for the requested purpose. An unchanged revision or later request expiry is insufficient: purging, purged and the exact read-only deadline refuse release. Keep vault, backup, installation, membership/signing and TLS secret domains separate. There is no master-key export or activation method.

- [ ] Red tests assert exact venue/artifact/key-version/purpose/expiry and lifecycle revision, old-key recovery without original server, wrong-principal refusal, support revoke during decrypt, no unrelated key or master key, and isolated verification with zero fiscal/payment/message effects. Include forged/stale human contexts, stolen emergency IDs and valid grants presented by another authenticated operator. Pause decrypt until the read-only deadline passes without changing revision or request expiry; require no key release. Repeat for purging and every existing recovery-request/recovery release path. Include live dependencies preventing retirement and two venues sharing platform keys.
- [ ] Extend the existing dependency report for old snapshots, streams, active export/recovery and queued effects before permitting retirement. KMS request region stays Spain. Test scheduled deletion as pending, not completed, and require later observed completion; do not choose the unresolved waiting policy or destroy a shared key.
- [ ] Run disposable backups `keys.test.ts key-operations.test.ts key-service.test.ts recovery.test.ts managed-streams.test.ts worker.test.ts`, red then green; typecheck. Use a fake KMS adapter locally. Runtime IAM, access-country, key-cache cancellation and Spain-key/Paris-copy recovery need later authorised proof.

**Stop:** No real KMS resource/grant, key replication, production custody claim or final key-deletion policy. No fiscal writer activation during verification.

## Slice 8: Resumable full exit export and portable keys

**Prerequisites:** Slices 4, 6–7 and pinned Waitron export/capture/module-state/stop contracts. Cloud must not invent a SQLite capture or externally keyed vault format.

**Files:** Add `packages/backups/src/exit-export.ts`, `test/exit-export.test.ts`, `test/exit-export-restart.test.ts`; extend existing catalogue, object-transfer and recovery authorisation seams. Add `packages/account-http/src/exit.ts`, `test/exit.test.ts`, wiring in `src/server.ts`; add `apps/portal/src/exit-screen.ts`, `exit-controller.ts`, `exit-types.ts` and wiring in `src/app.ts`, `src/main.ts`, `src/screens.ts`, `src/api.ts`, `src/locale.ts`; extend `packages/ui-smoke/test.mjs` with exit cases. Durable export schema uses a resolved migration slot.

**Proposed interface:** Export `ExitExports` from a new `./exit-export` entry in `packages/backups/package.json` for account-http consumers; retain existing exports. `ExitExports.prepare(ref:LifecycleRef,operationId:string):Promise<{exportId:string;status:'preparing'|'ready'|'failed';capturedAt:string|null;verifiedAt:string|null}>`; `download(exportId, ownerAuthority, signal):Promise<ReadableStream<Uint8Array>>` rechecks fresh owner authority, venue and revision during transfer. Specify a versioned manifest referencing a consistent full SQLite database, latest documented backup, portable decryption key, required module state, checksums and offline restore instructions. Also include last verified backup if latest is unverified; show missing tail/freshness. Never export an AWS master key or omit an unresolved vault dependency.

- [ ] Red tests crash/resume at every staged part, compare digests and fiscal records, deny billing-only/other-venue/stale owner authority, expire links and cancel readers on deletion/revocation. A failed final capture preserves the best older copy and reports failure, not a fresh-looking export. Assert no key/payload in logs.
- [ ] Local acceptance restores the downloaded bundle without old server or Cloud account, through the **accepted pinned Waitron consumer**, without activation. If that consumer is absent, land only a disabled adapter with fake-contract tests; do not mark portable restore proved. Show exact warning: **You are now responsible for keeping your fiscal records. Download and check your copies.**
- [ ] Run disposable backups `exit-export.test.ts exit-export-restart.test.ts`, account-http `exit.test.ts`, plus existing recovery/object-transfer/security tests, red then green and typecheck. Run `pnpm --dir packages/ui-smoke exec node --test --test-timeout=120000 --test-name-pattern='exit' test.mjs` for the new exit browser case. Run the agreed offline consumer command only after its real contract/command is pinned; this roadmap does not invent one.

**Stop:** Unknown export readiness blocks destructive runtime/disk cleanup. No invented fiscal retention period, row rewrite or generic raw-log export.

## Slice 9: Enforce service end, read-only recovery and producer fencing

**Prerequisites:** Slices 4–8; accepted Waitron stop/final-capture and producer-revocation acknowledgements, including all promotable peers. D88 activation/fencing remains separate.

**Files:** Extend `packages/registration/src/data-lifecycle.ts`, `installations.ts`, `relay-messages.ts`, `relay-worker.ts`, `email-outbox.ts`, `support-grants.ts`; backups `src/captures.ts`, `catalogue.ts`, `managed-streams.ts`, `worker.ts`, `retention.ts`, `exit-export.ts`, `key-service.ts`, `recovery.ts`, `recovery-request.ts`; translation `src/worker.ts`, `machine.ts`; remote-access `src/placement.ts`; their existing tests. Create `packages/backups/src/exit-lifecycle.ts`, `test/exit-lifecycle.test.ts`, `test/exit-lifecycle-restart.test.ts`; wire the exit HTTP/portal surface from slice 8. Schema changes remain separately allocated.

**Proposed interface:** `advanceExit(ref:LifecycleRef,operationId:string):Promise<{state:LifecycleState;stop:'pending'|'confirmed';export:'preparing'|'ready'|'failed'}>` consumes bound Waitron stop/final-capture evidence from an accepted adapter. A missing heartbeat, route removal, revoked Cloud credential or pod deletion is not stop proof. Record stop of sales/filing, outstanding outside outcomes, final state and any missing tail before cleanup; preserve fiscal records unchanged.

- [ ] Red tests `cancel_twice_same_deadline`, `old_upload_cannot_publish`, `restart_cannot_reissue_producer`, `read_only_retains_download_verify_recovery`, `resubscribe_before_deadline_requires_existing_data`, `exact_deadline_or_purging_refuses_restore`. Stop uploads/capture scheduling, translation, venue messaging and support grants **for the ended service**, revoke producer credentials and reconcile in-flight calls. Keep Cloud's separate account/billing/necessary notices purpose-specific rather than indiscriminately deleting account access.
- [ ] Test every producer with a paused outside call before/after effective end and revision change; resume it and assert no new object/credential/result is published. Track already issued credentials and accepted messages/commands until retirement/outcome is known. Gate every existing/new recovery and key release before/after waits with lifecycle state and database UTC time, including current-revision requests whose expiry is later. Preserve read-only download, isolated verification and instructed recovery until the fixed deadline; restoration still uses normal Waitron fence/activation gates. Subscribed last-verified protection must not prolong exit retention.
- [ ] Red race tests combine export/explicit earlier delete/key retirement/retention/resubscribe and two workers. Earlier verified delete withdraws links, cancels readers and supersedes ordinary retention after exception review. Once purging starts, no restoration until outcome is known; after purge a fresh subscription cannot recover the old generation. Replaying a platform backup must reapply the tombstone before access.
- [ ] Run disposable focused backups `exit-lifecycle.test.ts exit-lifecycle-restart.test.ts`, registration `data-lifecycle.test.ts relay-worker.test.ts support-grants.test.ts`, translation `worker.test.ts`, remote-access `placement.test.ts` and account-http `exit.test.ts`, red then green; typecheck. Mandatory current-head CI retains the full package and dependent suites, including existing security and fiscal allocation tests.

**Stop:** No customer cancellation offer until stop/export and all-copy semantics are qualified. Unknown stop/effect/export outcome is pending/failed, never success or permission to discard the only ledger.

## Slice 10: All-copy purge and honest deletion receipts

**Prerequisites:** Slices 2, 4, 7–9; lawyer questions 1, 2 and 5 resolve exceptions, shared-backup expiry and the KMS waiting conflict before enablement. A fake adapter can test pending states without resolving those policies.

**Files:** Create `packages/backups/src/venue-purge.ts`, `test/venue-purge.test.ts`, `test/venue-purge-restart.test.ts`; extend `storage.ts`, `catalogue.ts`, `key-operations.ts`, `exit-export.ts`; registration lifecycle/history/email/relay cleanup seams; account-http exit status and portal receipt surface. New durable inventory/effect state uses resolved migration slots. Do not repurpose transient history cleanup as the lifecycle.

**Proposed interfaces:** `CopyObservation={copyClass:string;resourceReference:string;status:'present'|'absent'|'unknown'|'pending_exception'}`; a provider-specific `VenueCopies.enumerate(ref):Promise<CopyObservation[]>`, `remove(ref,observation,effectId):Promise<void>`, `observe(ref,observation):Promise<CopyObservation>` replaces the insufficient one-key remove assumption. The journal records intents, pagination cursors, versions and uncertain replies. `purgeVenue(ref,operationId):Promise<{status:'pending'|'complete';remaining:CopyObservation[]}>` reports complete only with observed absence across the qualified inventory and resolved final key state.

- [ ] Write red inventory tests covering home/Paris object versions and delete markers, continuous streams/snapshots, disks/disk snapshots, replicas/caches, verifier scratch/staging, exports, multipart uploads, queues, support attachments, logs/identifying metadata and shared platform/database backups. Assert an empty first page, a missing API capability or an unknown version never proves absence.
- [ ] Test lost delete reply/restart and stale uploader/worker completions: status lookup precedes retry, old generations stay tombstoned and one venue cannot erase another's object or shared key. Copies in shared backups remain **pending deletion** until an approved bounded expiry and isolated restore process reapply deletion instructions before access. Verify eligible copies are gone by day 120.
- [ ] Test withdrawal of all readers/access and cached/plaintext data keys at deadline separately from ciphertext removal and KMS scheduled/completed deletion. Preserve needed versions through authorised return/recovery, then check every dependency before retirement. A scheduled KMS delete, cryptographic refusal or ciphertext erasure alone cannot mark all plaintext/export copies deleted. Retain Cloud’s billing records and sealed account and security evidence as described in the design. Test that backups are gone by day 120 without proof of return, and that other unreturned venue data is sealed.
- [ ] Run disposable backups `venue-purge.test.ts venue-purge-restart.test.ts key-operations.test.ts`, registration `data-lifecycle.test.ts history-cleanup.test.ts`, account-http `exit.test.ts`, red then green; typecheck. Receipt contains policy/revision, copy classes, observations/retries, exceptions and final key state, never deleted payloads. Provider-backed completion requires separately authorised qualification, not these mocks.

**Stop:** Leave the final production destruction step disabled pending specialist confirmation. Leave AWS key deletion unscheduled and preserve shared keys.

## Slice 11: Rights and incident handoff without competing application tools

**Prerequisites:** Slice 2 role/flow mapping and existing D104 runbook. D104 hands-on integration waits until 3 November; A980/A664 specialist and fiscal gates stay open.

**Files:** Extend `docs/incident-response.md`, `docs/operations-status.md`, register/annex docs; add `packages/registration/src/privacy-handoff.ts`, `test/privacy-handoff.test.ts`; reuse `email-outbox.ts` delivery evidence and bounded `packages/account-http/src/diagnostics.ts`/`test/diagnostics.test.ts`. No duplicate application rights dashboard or unreviewed automatic attachment route.

**Proposed interfaces:** `recordPrivacyHandoff({requestId,venueId,kind:'rights'|'incident',awareAt,categories,contactReference,nextUpdateAt?}):Promise<{handoffId:string}>`, with minimal access-controlled evidence and durable notice attempt/delivery/acknowledgement records. An authenticated internal operator supplies verified routing; this is not permission to accept arbitrary public venue IDs.

- [ ] Red tests route verified venue-data rights requests to the venue, Cloud-own controller records to its separate contact/process, and preserve A980's staff/admin export permissions and immutable fiscal records. No new requests list, allergy hint or venue-backup region warning. Respect all answered A980 O1–O10 decisions without claiming application implementation.
- [ ] Incident tests record awareness immediately, send prompt initial notice without complete investigation, then phased updates; failed delivery escalates to D104's single on-call path immediately. Cloud has no 72-hour grace period. Public status contains no personal identifiers/payload; diagnostics and reports follow A980 O9 masking/manual review and P8 role confirmation.
- [ ] Run disposable registration `privacy-handoff.test.ts email-outbox.test.ts` and account-http `diagnostics.test.ts`, red then green; typecheck. Review EN/ES guide links against A980 rather than implementing its tools in Cloud.

**Stop:** No new legal conclusion, fiscal erasure, raw bug-report forwarding or provider/email qualification. D103's measured alert implementation is a separate work item.

## Slice 12: Qualification ledger before any enablement (documentation boundary)

**Files:** Extend `docs/launch-evidence.md`, service register/annexes, `docs/backlog.md` and relevant local proof docs with actual accepted receipts, source/image/config pins and limitations. No provider automation is prescribed or authorised by this slice.

- [ ] For each selected service shape, require real pinned Waitron stop/capture/restore/fencing/activation and external-vault contracts; D88's shared-host isolation, A951/public access and broader hosting decisions still need separate acceptance. A local fake or source read cannot discharge them.
- [ ] Require exact provider/entity/access-location evidence, qualified Paris backup with Spain-key dependencies, D102 sender/region/account and live-delivery proof, support cancellation/audit proof, all-copy purge/key completion evidence, monitoring/incident handoff and owner reliability/pricing decisions. KMS waiting and shared-copy exceptions must match the accepted contract. Record unknowns as open gates.
- [ ] Require separate provider/resource/spending/deployment authority before any real rehearsal. AI additionally requires the separately accepted eligibility rule/examples/limits and qualified supplier; a later enabling change needs its own plan and refusal tests. No candidate substitution or generic enable environment variable.

**Stop:** This ledger records evidence; it grants no service, deployment or build authority.

## Coverage map and self-review

| Approved spec section / acceptance case | Owning slices and observable check |
| --- | --- |
| 1 choices and boundaries | Global constraints; 1, 3, 6–10; approved 24h/Paris/exit rules, cold scope and separate enablement preserved. |
| 2 application map / Cloud-purpose roles | 2, 11; one A980 map, complete Cloud register and separate rights routing. |
| 3 agreement and five annexes | 2, 12; named entities/instructions, assistance, onward authorisation/objection hold, exit/audit evidence; legal gates open. |
| 4 country/version/placement/credentials/outbound | 1, 3–5, 7, 12; unknown/global/stale denied before send, late grants retired, logs/keys home, conditional extra copy and separate SES. |
| 5 machine/support/emergency | 6–7; per-action venue-visible durable evidence, no admin bypass, active cancellation acknowledgement, both emergency facts and immediate report, old-key verification without activation. |
| 6 return/clock/concurrency/copies/keys | 4, 8–10; portable offline restore, actual freshness, fixed UTC deadline, all producer races/restarts, all copies and pending residual/key states. |
| 7 rights/incidents | 11; verified routing, no competing tools, prompt notice/failed-delivery escalation and private phased evidence. |
| 8 Spain unknown region/global | 1, 3, 5; zero send; Paris requires qualification; keys/logs remain home. |
| 8 EU SES / another country | 3, 5, 12; purpose-specific qualified exception, no universal Spain restriction or provider fallback. |
| 8 Croquetas / Marta contact-health text / house style | 1, 12; all denied across both efforts/retries; later allow work blocked on separately accepted rule. |
| 8 support denied/wrong/revoked/expires | 6–7; no new release, active stop visible, accepted outcome reconciled, no secret audit content. |
| 8 emergency one fact / valid emergency | 6; one fact refuses, both require evidence/scope/expiry/audit/report. |
| 8 machine older-key backup | 7–8; scoped version/artifact, lost original, no business worker or fiscal activation. |
| 8 duplicate cancel / export crash / early delete | 4, 8–10; same operation/deadline, resumable bundle, explicit delete supersedes ordinary retention, fiscal rows unchanged. |
| 8 day-90 resubscribe / lost delete reply | 4, 9–10; one serialized decision, observed outside outcome, no resurrection or false completion. |
| 8 incident / rights | 11; correct controller/venue handoff, minimal private evidence, no public personal data. |
| 9 conditional delivery / O1 | Publication and separate build/enablement gates here; O1 answered, no repeat question. |
| 10 lawyer questions 1–6 | 2, 6–12; all open, including AI eligibility and KMS/shared-copy deadline conflict. |
| 11 provenance / limits | Actual-seam table and pinned approved design; source inspection never labelled runtime evidence. |
| Review focus 1–5 | Named red assertions in 1; 4–5/9; 6–7; 4/9–10; 7–10 respectively. |

Self-review checks the approved spec against this map, confirms existing seams and command entry points, and distinguishes proposed interfaces from landed ones. Slices 1–3 are SQL-free; later schema tasks need an actually available reconciled slot. Later adapters stop at missing shared/provider/legal prerequisites instead of inventing protocols. Local slices 1–5 have build authority; slices 6–12 remain unauthorised. Publication enables no service.
