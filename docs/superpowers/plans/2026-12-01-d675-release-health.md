# D675 release health and resume

In the two-cell local rehearsal, approve one pinned release. See the second cell offered after 24 healthy hours, then approve it separately. When a release stops, use the country action list to approve recovery. The watcher assigned D675 at 02:55 CET on 1 December in Lane J `queue.md`. The 22 October design covers local building and rehearsal. [D114 §1](2026-11-17-d114-release-waves.md#1-rehearse-a-country-release) · [D673](2026-11-30-d673-local-country-release.md) · [Design](../specs/2026-10-22-cloud-production-deployment-design.md)

## Health first

In `scripts/country-release.mjs`, run three bounded journeys against the applied cell. Reuse D673’s kind and Flux setup. Start the existing `compose.yaml` local service roles for that cell’s database: TLS proxy, Mailpit and email worker, gateway and manifest worker, and SeaweedFS. Point the proxy at the Flux-managed account Service. Pair a disposable paid venue on the private network. Keep the second cell as the baseline witness in the first rehearsal. Before a cell can report healthy, it needs its own scoped synthetic venue and working probes. Keep credentials and trust roots outside Git.

- **Sign-in.** Reuse `requestIntegrationApi` and `createObserverLogin` in `scripts/test-cloud-integration.mjs` through the local TLS proxy. Complete a fresh password and Mailpit challenge and read `/api/account/session` with the new cookie.
- **Remote access.** Set up the paired WireGuard peer and certificate once with `deploy/test-cloud/test-fixtures/integration-paid-remote*.mjs`. Each sample refreshes the venue’s signed installation configuration against the cell’s account origin, then checks the trusted staff endpoint returns that venue’s native response through the gateway.
- **Backup.** Run `snapshot-publish` through `integration-control.mjs` and `integration-venue.mjs` in `deploy/test-cloud/test-fixtures/`. Require a fresh signed reserve, upload and successful Cloud publish with matching ID and digest. Read that ID back through `/api/account/backups/list` as the synthetic owner. The watcher uses normal venue and account credentials. The backup service keeps its storage keys.

In `packages/registration/src/cloud-action-worker.ts`, check cell, applied revision, digest and effect before and after the journeys. Keep five-minute sampling outside the disruption lock and save against unchanged progress. Failures latch a hold and clear the interval. Require matching evidence at most ten minutes old and 24 continuous hours before proposal and again before dispatch. A small additive migration clears legacy readiness time once in `cloud_country_release`. Register it in `migrate.ts`, update current ledger checks and preserve saved actions and holds. Keep the existing guarded `--propose-next` through the health slice.

## Propose and resume

Have `watch` choose the next cell from saved progress and use the existing locked `proposeRelease`. Remove `--propose-next` when automatic proposals land. Use P4’s `release_resume` for a stopped request, bound to its hold and observed cell, revision and baseline or confirmed effect. Consume the operator’s exact 15-minute approval under the existing locks. Health resume keeps the original confirmed action and clears both sample timestamps. The next successful sample starts a new interval.

Keep the held patch and its reason in history. An approved resume reopens the same first-cell release, or repoints progress to the preceding confirmed cell and restarts its health window. The existing `release_expand` path then offers a new attempt with a fresh baseline and separate approval. Only an approved resume can reopen a definitively held attempt. Reconcile uncertain replies against the original stored effect. Ask the watcher whether to cover a confirmed-impossible old patch and a newer corrective release in this slice.

## Checks and split

Start with failing PostgreSQL checks in `packages/registration/test/cloud-action-worker.test.ts`. Pin each missing journey, the exact 24-hour boundary, later failure after approval, fresh resume and one new attempt after a refused patch. Preserve the existing no-patch and effect-reconciliation assertions. List D673’s deliberately changed early-proposal checks under **Changed test checks**. Test the migration against a saved readiness interval.

Stop Mailpit delivery, the paired peer and storage one at a time. Observe each real failure, the other journeys passing and the second cell unchanged. Use a fresh run for success after a latched hold until resume ships. Update `docs/local-deployment.md` and `docs/backlog.md`, including the watcher’s 02:59 live App decision when updating D114. Split health first if three hours to a pull request is at risk. Estimate 240 product, 140 test and 180 local setup lines for health, then 160 product and 120 test lines for proposal and resume. Scope is disposable local rehearsal. Keep the production refusal and existing operator screen.
