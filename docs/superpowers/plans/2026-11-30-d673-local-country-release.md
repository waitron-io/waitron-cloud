# D673 local country release

Approve one digest-pinned account release in the existing country actions screen. See Flux apply it in the first local cell scope. Make that account service unhealthy and verify the second scope stays on its baseline.

The watcher assigned D114 section 1 on 30 November at 23:23 in Lane J `questions.md`. The owner approved local building and rehearsal on 22 October. [D114](2026-11-17-d114-release-waves.md#1-rehearse-a-country-release) · [Owner decision](../specs/2026-10-22-cloud-production-deployment-design.md#12-what-approving-this-design-allows-and-what-is-left-open)

## Cut cleared by the watcher

Use one disposable kind cluster, two namespaces and one real account Deployment per namespace. Reuse the local-stack account image, schema gate and Mailpit operator setup. Each cell has its own synthetic PostgreSQL dependency outside Flux. Build the baseline from the completed D673 head and the candidate from a signed local test commit on that same schema. Record both and use an owned local registry. Keep secrets outside Git.

Use the retired `scripts/kubernetes-git.mjs` as a reference for pinned Flux, a read-only Git mirror reachable from the cluster and applied-revision checks. Add the source and root pairs with `wait: true` and namespace-scoped apply credentials in `deploy/kubernetes/release-local.yaml`. Add `deploy/kubernetes/release-rbac.yaml` for named source and root reads and a named source patch.

Defer the three-journey health sample, automatic next-cell proposals and resume to a later D114 slice. Use account readiness and test the 24-hour gate with a clock the tests control. Keep the Spain renderer, worldwide button, hosted upgrades and provider deployment outside this work.

## Publish and apply

- D114 section 2’s GitHub workflow will call the same product command, `node scripts/country-release.mjs publish <private-config> <release-sha>`. Take the full reviewed release SHA already reachable from the branch Flux fetches. That commit contains `release.json` with the source commit and image digest, plus the exact `account/` manifests Flux applies. Verify the Deployment image matches. Append once to the configured country request branch and read back after a lost reply. Verify the same binding on consumption.
- The script’s `watch` command checks the schema and provides local Kubectl reads, conditional patches and readiness samples to the release worker in `packages/registration/src/cloud-action-worker.ts`. Test the worker’s decisions using supplied evidence. Release needs explicit local configuration and refuses to dispatch when `NODE_ENV=production`. Restart and drain keep their existing demo gate.
- Reuse `proposeCloudAction` and operator notices for `release_expand`. Bind the candidate SHA, installed SHA and cell in `target`, `evidence` and `cell`. Use one occurrence per release, cell and attempt. A changed baseline supersedes a pending review. Start another attempt only after rejection or expiry before dispatch. Once marked for dispatch, keep the same request for reconciliation. The existing country operator approves in `/operator/actions`.
- Add one country row with the active release, cell, P4 request ID, hold and health timestamps. Register the additive SQL migration in `packages/registration/src/migrate.ts`. Update current-ledger count and tail assertions and preserve historical checks.
- Under P4’s locks, recheck the saved request, enabled operator, 15-minute approval and live baseline. At expansion dispatch check the saved hold before the 24-hour health gate. Use PostgreSQL time for expiry and health in the worker. Commit the marker, then patch the exact source version with the candidate commit and effect ID. On restart or a lost reply, read back the effect. Confirm only on matching artifact, Ready current-generation root and exact applied SHA. Hold uncertainty.
- Sample `/api/health/ready` on each local Service port-forward with its configured portal Host header, outside the disruption lock. Check the same applied revision, fully updated Deployment and pinned image before and after each probe. Clear the healthy interval and hold on failed, missing or wrong-revision evidence. Use five-minute samples and a ten-minute maximum age locally.

## Delivery and checks

The watcher cleared this plan on 30 November at 23:44 in Lane J `questions.md`. Slice 1 contains the worker, migration, shared publisher and product tests. Slice 2 contains the local Flux setup, live rehearsal and guide. Open the slice 1 pull request on its own if the cluster is still failing around hour two. The budget is three hours to an open pull request.

- Write failing product checks first. `scripts/country-release.test.mjs` covers publication, exact manifest binding and replay. Run the local adapters against actual services. `packages/registration/test/cloud-action-worker.test.ts` uses PostgreSQL for the production refusal, approval expiry and binding, effect reconciliation and the 24-hour boundary with a controlled clock, including healthy eligibility and holds from failed, stale or wrong-revision samples.
- Re-run `packages/account-http/test/cloud-actions.test.ts` and affected current-ledger registration and translation tests. Record every changed check. Use the actual run to check rehearsal setup.
- Follow `docs/local-deployment.md` in an owned cluster. Check that the first credential cannot patch the second source. See the first cell run the approved digest within 180 seconds, and see one effect after restart. Read a healthy sample, stop the first cell’s PostgreSQL and require a failed readiness sample. Use `watch --propose-next` in the rehearsal to register the second proposal, then approve it through the same screen. Require the recorded health hold to be the dispatch refusal. Read the second source pin, applied revision and image at baseline. Allow 30 minutes from first approval. Save the decisions, revisions and cleanup result. Update `docs/backlog.md`.
- Estimate 600 product lines, 350 test lines including ledger updates and 100 lines for the local setup. Count checked-in rehearsal setup against the queue’s size stop.
