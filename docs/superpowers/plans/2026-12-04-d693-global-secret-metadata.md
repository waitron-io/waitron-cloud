# D693 · Remove unused global secret metadata · Plan for approval

The watcher assigned D693 in Lane G’s `queue.md` and `questions.md` at 20:04 CET on 4 December. Prove the two global secrets have no reader, then remove their metadata using mocked plans and offline checks. D115 takes priority when Lane J releases shared Test Cloud.

## Reader check

On `1702b8e62`, the first command below had no runtime matches, and the synthetic call matched. The focused selector and renderer tests passed both cases, including refusal of a global handoff by the Spain renderer. Repeat the commands on the build base. Require exit `1` for the first search and a match from the control. Investigate any new matches.

```sh
reader_pattern='waitron-global[/_-](email-key-ring|sign-in-signing|recovery)|(^|[^a-z])sign-in-signing([^a-z]|$)|@aws-sdk/client-secrets-manager|GetSecretValue|get-secret-value|aws_secretsmanager_secret_version|SecretProviderClass|ExternalSecret|([.]|\b)(backup_secret_refs|secret_refs)([.]|\[|[[:space:]]|$)'
git grep -niE "$reader_pattern" HEAD -- apps packages scripts .github deploy ':!deploy/aws/**' ':!*.test.*' ':!*.md'
printf '%s\n' 'client.send(new GetSecretValueCommand({ SecretId: "waitron-global/sign-in-signing" }))' | rg -ni "$reader_pattern"
```

In `deploy/aws`, the two names trace to custody, input validation, handoff and permission declarations. Global workloads have zero secret-read attachments (`modules/workload-permissions/main.tf:5`). The cold recovery grant names the two replicas (`modules/scope-permissions/main.tf:21`). The handoff CLI copies references (`handoff.mjs:8`), and `deploy/kubernetes/render.mjs:148` only accepts Spain `es-01`. The guide describes the shells and grant. The repository search found no procedure using them.

## The change

A new global stack’s mocked plan omits the two secret records, their replicas and the grant for those replicas. The console keeps its current sign-in, and Spain keeps its application secrets and recovery access.

1. Change the custody and global composition assertions first and see them fail on the existing resources or grant.
2. Empty the global secret set in `deploy/aws/modules/custody/main.tf`. Require both global secret maps to be empty in `deploy/aws/modules/{scope-permissions,workload-permissions}/variables.tf`. In `deploy/aws/modules/scope-permissions/{main,outputs}.tf`, set recovery policy count to one for Spain and zero for global to avoid an empty permission. Spain’s policy instance becomes `aws_iam_role_policy.recovery[0]`. The AWS source checker rejects explicit move blocks (`deploy/aws/inspect.py:152`).
3. Keep the encryption keys, global recovery-role identity checks, state and database recovery references, Spain permissions and replicas, and the secret deletion guard. Keep the v1 fields `secrets` and `recovery.secret_refs` as empty global maps. Use only offline and mocked plans. If a later authorised plan finds protected secrets already in state, stop at the guard.

## Existing tests and size

- `deploy/aws/modules/custody/tests/custody.tftest.hcl`, `independent_global_custody` expects zero application secret instances, empty primary and backup maps, four encryption keys in each region and no replication role.
- In `deploy/aws/modules/{scope-permissions,workload-permissions}/tests/custody.tftest.hcl`, `independent_global_permissions` uses empty secret maps. Scope admission stays `true` with zero recovery and replication attachments. Workload permissions keep the `api` role and zero attachments. Adjust Spain policy indexing in the three scope-permissions checks and preserve their assertions.
- In `deploy/aws/roots/global/tests/composition.tftest.hcl`, `data_topology_retains_every_secret_copy` expects both reference maps empty. The one- and two-cell scope cases expect `admitted = true`, `storage = null` and `attachments = {}`. Update their messages and the scope permission test title in `deploy/aws/topology.test.mjs`.
- Clear both maps in 35 custody overrides under `deploy/aws/roots/global/tests/{integration,edge,evidence,handoff}.tftest.hcl`. In `deploy/aws/handoff.test.mjs`, expect the empty global maps in the existing one- and two-cell handoffs and selection checks. Preserve Spain’s expected object and every suite count. Rerun the affected tests and require all selected jobs in the current-head `aws-infrastructure` workflow.

Estimate 17 files and roughly 10–15 configuration lines, 13–19 test lines, 38 fixture lines and 10–15 prose lines changed. Fixture replacements count as about 38 added and 38 removed. Update `docs/aws-infrastructure.md` and remove the finished clause from `docs/backlog.md`, leaving its independent live work open.
