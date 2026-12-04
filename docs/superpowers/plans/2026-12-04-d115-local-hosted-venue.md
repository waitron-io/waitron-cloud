# D115 local hosted venue implementation plan

After the run, you can get HTTP 200 from one synthetic Waitron server in a gVisor sandbox in the local Spain cell.
Replace its pod normally and see the same venue data on its original disk.
The Lane G watcher set this scope on 4 December 2026 at 06:33 CET in `~/waitron-campaign-g/questions.md`. Claude reads this draft and the watcher clears it before the build. The owner approved gVisor on 23 October.

Keep countries independent and give each venue its own sandbox, namespace and disk. [Production design §3](../specs/2026-10-22-cloud-production-deployment-design.md#3-what-this-design-corrects-in-the-existing-proposals) · [§5](../specs/2026-10-22-cloud-production-deployment-design.md#5-placing-venues-and-moving-them-before-machines-get-hot)
Use the existing disposable kind country-cell topology and support manifests. Keep this workload cluster-local, with no customer access.
[Local rehearsal](../../local-deployment.md#rehearse-a-pinned-account-release) · [Local manifests](../../../deploy/kubernetes/local-checks.yaml)
Out of scope are provider resources, customer data, fiscal changes, a production release, control-plane changes, Cloud account onboarding, handover, backups, moves and deployment automation.

## Build

- Start with one failing check in `deploy/kubernetes/render.test.mjs`. Read the manifest from disk and assert one Waitron replica, the pod’s `RuntimeClass` pointing to `runsc`, and one claim mounted at the Waitron state directory.
  Check that the Service stays inside the cluster and the pod has no host networking or host ports.
- Run `node --test --test-name-pattern='local hosted venue' deploy/kubernetes/render.test.mjs`. See the new case fail for the missing workload, then see that same case pass after adding it.
- Add `deploy/kubernetes/hosted-venue-local.yaml`, an opt-in JSON manifest list like `local-checks.yaml`. Give `waitron` a headless Service and a one-replica StatefulSet in the `hosted-venue-local` namespace.
  Use one `ReadWriteOnce` disk claim that the StatefulSet reattaches to the replacement pod, and an HTTPS readiness probe on `/health`. [StatefulSet storage](https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/#stable-storage)
- Mount the claim at `/var/lib/waitron/state` with write access for Waitron’s UID/GID 10001, including the default `state/venue` database directory. Use HTTPS on 8443, disable the port-80 landing listener and use loopback-only `kubectl port-forward` for the operator.
- Build the `runtime` target of Waitron’s `deploy/Dockerfile` at `cd3ae745c950964e2c6cf6fb8c4ef36ea619da59`. Record the image ID, load the commit-tagged image into kind and set `imagePullPolicy: Never`.
  Keep the image’s `node /app/node-entry.js` entrypoint.
- Use `WAITRON_ENV=preproduction` and the existing demo `/setup-api/provision` request in Waitron’s `apps/server/src/boot.test.ts` and `apps/server/src/testing/boot-harness.ts`.
  Set a distinctive synthetic legal name and an `example.test` address. Wait for the setup’s requested restart before taking the baseline.
  The D112-S receipt at `~/waitron-campaign-g/receipts/d112-s-paired-20261204/result.md` used this source pin and a disposable stamp for production mode. The demo path uses the unstamped image.
- Add focused build, apply, port-forward, check and cleanup commands to `docs/local-deployment.md`. Update the D115 entry in `docs/backlog.md` with what the run showed and what stays open.

## One Linux cluster run

Pass only if both pods show actual `runsc` use and Waitron’s `/health` returns HTTP 200 with a recorded duty pass (`lastPassAt`).
The pod UID must change, the bound claim UID and volume must stay the same, and the saved synthetic legal name must match the value entered at setup on both reads.

1. Use an owned disposable Linux environment with a fresh kind cluster laid out like the existing country-cell rehearsal. Use an explicit kubeconfig for this cluster.
   Install `runsc` and its containerd shim only inside the owned node and configure the `runsc` handler there. Shared live and staging clusters and system-wide installs on the shared test box are out of scope. [gVisor containerd setup](https://gvisor.dev/docs/user_guide/containerd/quick_start/)
2. Apply the opt-in manifests and provision the demo once through the loopback forward while the pod is running. Then wait for readiness.
   Record the pod and claim UIDs (their Kubernetes object IDs), the bound volume and the running sandbox ID. On the node, match that sandbox ID to a live `containerd-shim-runsc-v1` process.
3. Use a fresh loopback port-forward and check HTTPS `/health` with the venue’s test CA. Save its status and body. Read the one `taxpayer.legal_name` row from `state/venue/venue.db` using read-only SQLite in the Waitron container.
4. Run `kubectl delete pod waitron-0` in the venue namespace with normal termination. Wait for a new UID and readiness, then repeat the sandbox, claim, health and data checks without provisioning again.
   Save the results in the PR and remove only the disposable resources you created.

## Size and follow-ups

Estimate 75–100 lines of product manifests and 25–35 lines of permanent tests. Use the documented commands for the Linux run.
Allow 40 minutes for manifests and test, 70 for image and Linux run, and 55 for docs, review and opening the PR (2 hours 45 minutes).
Still open are production runtime and network isolation qualification, placement and moves, release and account integration, backups and recovery, and controlled or emergency handover with jointly accepted formats and separate build authority.
[Production design §9](../specs/2026-10-22-cloud-production-deployment-design.md#9-replace-a-venue-server-through-the-selected-handover-scenario) · [Deployment plan P6](2026-10-22-cloud-production-deployment.md#order) · [First hosted venue rehearsal](2026-11-30-d115-first-hosted-venue.md) · [Hosted venue design](../specs/2026-10-21-cloud-hosted-venue-design.md)
