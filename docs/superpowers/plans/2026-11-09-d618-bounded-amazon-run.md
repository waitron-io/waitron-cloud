# D618: one bounded Amazon experiment

These launch and proof commands describe the [historical source](https://github.com/waitron-io/waitron-cloud/tree/52081c74b07e6bc95657c353113c27b6002b9b78).

**Authority:** owner 9 November 15:17/21:25; watcher 23:11 approved PR1; owner 10 November 08:36 approved building **PR2**, approximately 550 changed lines, **stop at 825 additions plus deletions**. The owner alone checks the account and starts Amazon spending. The 473-second Claude plan read and correction preceded building.

**Finish:** one owner-started three-machine experiment repeats D620's signup, pairing, remote-access/refusal and captured-backup restore checks before/after manifest host C stops, then deletes everything. PR1 supplies the local kind rehearsal; it establishes no production, data-failover or session-continuity claim.

**PR1 file estimates, additions/deletions:**

| Category | Exact files | +/− |
| --- | --- | --- |
| Production | `scripts/kubernetes-check.mjs` | 105/20 |
| Tests | `scripts/kubernetes-check.test.mjs`; new `scripts/kubernetes-worker-loss.test.mjs` | 115/0 |
| Configuration | `package.json` explicit test list | 1/1 |
| Documentation | this page; `docs/backlog.md` | 43/29 |
| Support | none | 0/0 |

Approximately **314 changed lines**, one PR within three hours. If it exceeds 400, stop with actual counts and the smallest coherent cut; preserve assertions.

- [x] **Test first:** observe failures for verifier deletion/rebinding, role/node refusal, stopped-before-replacement ordering and failure cleanup; implement minimally. Adapter tests own commands/order/repetition; the opt-in runtime test owns both complete journeys. Keep all D620 assertions and existing selected-point drain, jobs, limits and integration guards.
- [x] **Reuse:** export the existing main block as `runKubernetesCheck(target)` in the same file. Settings `kind` and `kind-worker-loss` use an owned `d620-<uuid>` cluster/context, namespace `default`, Docker network `kind` and inspected addresses. Keep the normal one-node command; reject unknown settings/bindings. Delete/wait for the completed verifier before applying its next point; preserve stage/error, termination reason/code and logs through cancellation and replacement.
- [x] **Rehearse:** existing pinned kind/Kubernetes images; A/control-plane hosts Cloud/database/storage/gateway, B the verifier, manifest permits B/C and initially prefers C. SIGKILL C, confirm stopped, mark it out of service, wait for its old worker's deletion and require replacement on B. Keep C off 900 seconds before journey two and through completion. Preserve TLS, forwards, host ports and PostgreSQL DNS. Watcher 23:45 approved one uniquely named, D618-labelled Linux Docker volume: record creation, inspect its mount point, mount into all three nodes at `/var/local/d620-config`, check private write/read/rename on each, and remove that exact volume after success/failure cleanup. Keep socket/file permission checks; Mac-backed socket chmod returned EINVAL.
- [x] **Validate/document:** native command `node --test scripts/kubernetes-check.test.mjs scripts/kubernetes-worker-loss.test.mjs`; full command `TEST_KUBERNETES_WORKER_LOSS=1 node --test scripts/kubernetes-worker-loss.test.mjs`; entry `node scripts/kubernetes-check.mjs --worker-loss`. Watcher 23:19/23:28 approves the shared Mac Docker wrapper, one lane, well above 15% free and without whole-workspace coverage. Check memory before heavy steps. Plan for 4 CPUs, 10 GiB RAM, 30 GiB disk and 30 minutes. Mark D570 dropped, remove its restart/cross-reference text, record PR1 evidence and PR2 pending in the backlog.

**PR1 result:** 10 November ARM64 Mac Docker, 1 pass/0 skips in 1,311.8 seconds; both 15-module restores, 900,043 ms before journey two and owned cleanup. Native checks: 23 pass, two opt-in skips. Linux x86 whole-cluster qualification remains unrun.

**PR2, build approved, owner-started run pending:** approximately 550 changed lines: production `scripts/{amazon-run,kubernetes-check,test-cloud-integration}.mjs` +170/−10; new `deploy/kubernetes/bounded-amazon/{bootstrap.sh,stack.yaml}` support +110/configuration +140; new `scripts/amazon-run.test.mjs` +70; this page and `docs/{backlog,aws-infrastructure}.md` +30/−20. Launcher/template tests own ordering and teardown; the owner-started run owns actual machine-loss/expiry evidence.

Use three x86 `m7i.xlarge` machines in `eu-north-1` (Stockholm, the owner’s 10 November choice, relayed and cleared by watcher 18:54/19:11), Debian 13/kubeadm 1.34.3, WireGuard/Flannel. Start from the x86 test box: the existing `default` Docker builder checks `uname -m`; save/SSH/import into every containerd store (`imagePullPolicy:Never`), A's Docker and B's nested verifier, checking the saved archive’s configuration digests through `crictl inspecti`. A and its nested verifier use the classic Docker store so the retained image-ownership checks compare the same configuration id. The launcher runs the existing journey on A before and after EC2 confirms C stopped. The mesh uses UDP 51821 because the Cloud gateway owns 51820. Bind Amazon outputs/context/node/instance/network identities separately from unchanged kind guards. A-owned configuration uses B/C-restricted NFS, mounted before kubelet with private write/rename checks.

Before launch, manually verify the practice account (STS expected identity/non-root plus Organization console), USD10 deny-launch budget/action/role (Budgets/IAM reads and policy simulation; permit teardown), external CloudFormation role (IAM/PassRole simulation), quota minus live usage, and month-to-date spend/current prices. CloudFormation supplies laptop-independent scheduled deletion before machines exist; the external role survives. OpenTofu stays mocked. Launcher `node scripts/amazon-run.mjs start|stop` waits for scheduled deletion from 90 minutes; deletion unconfirmed five minutes after scheduled expiry triggers deletion and reports `amazon.deletion_late` on timeout. Failure/cancellation deletes immediately. Billing/deletion failures can exceed USD10; check the bill before another run.

**Owner decision 10 November 08:40:** close D110 only after a passing Amazon run. D621 owns the original 900/90/300/180-second targets, database-host loss and production-mode service checks; do not add a separate backlog entry for them.

**Price read 10 November 2026:** [Amazon On-Demand](https://aws.amazon.com/ec2/pricing/on-demand/) and its [Stockholm price rows](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/eu-north-1/index.csv), effective 1 November, give Linux/shared m7i.xlarge USD 0.2142/hour (SKU CRUEMDX9AV9Q8348). Three × 1.5 hours = USD 0.9639. gp3 is USD 0.0836/GiB-month (SKU H33YTQG3Y9XKNSF3): three 60-GiB disks × 1.5/720 hours = USD 0.03135. [Public IPv4](https://aws.amazon.com/vpc/pricing/) is USD 0.005/address-hour: USD 0.0225. Incoming image transfer is free; allow one charged GB out at USD 0.09, without relying on the account’s free allowance. One subnet keeps machine traffic in the same availability zone. Total allowance: **USD 1.11 before / USD 1.35 after 21% VAT**, rounded up; actual runtime and outgoing bytes decide the bill.

Late deletion has no finite worst-case cap: a deny-launch budget does not stop existing machines. All three left running cost about USD 0.6785/hour before tax, USD 0.8210 after 21% VAT, plus transfer; 24 hours costs USD 16.29/19.71 plus transfer. A ten-minute delay adds about USD 0.114/0.137. Failed teardown reports failure; the owner must confirm deletion and read the bill before another run. [Owner commands](../../aws-infrastructure.md#one-owner-started-amazon-experiment) cover the manual prerequisites.

## Amazon runs

The fifth run (11 November) reached Ready nodes, but every pod sandbox failed with
`failed to find plugin "flannel" in path [/usr/lib/cni]`. A Debian 13 container's
`containerd config default` (containerd 1.7.24) printed `bin_dir = "/usr/lib/cni"` and
`sandbox_image = "registry.k8s.io/pause:3.8"`; Flannel and `kubernetes-cni` install
into `/opt/cni/bin`. `bootstrap.sh` now sets both and checks containerd's effective
configuration and base plugins; the launcher checks Flannel's plugin on every machine
once nodes are Ready (`node --test scripts/amazon-run.test.mjs`).

Run 7 (11 November, stack `d618-5a6df13c-…`, started 21:29 UTC) passed in
`eu-north-1`: both journeys returned results, C stayed stopped, the manifest pod was
replaced on B, and the stack's own schedule deleted it (`removed: true`;
`describe-stacks` then reported that it does not exist). It used a private wrapper
around `startAmazon` that keeps machines up only after a failure; no failure happened.
Kubelet's one-off "invalid capacity 0 on image filesystem" warning at start-up was
left as it is: it follows "Stats initialization may not have completed yet".
D621's speed targets, database-host loss and production-mode checks remain open.
