# D115 local hosted venue implementation plan

After the run, you can get HTTP 200 from one synthetic Waitron server in a gVisor sandbox in the local Spain cell.
Replace its pod normally and see the same venue data on its original disk.
The Lane G watcher set this scope on 4 December 2026 at 06:33 CET in `~/waitron-campaign-g/questions.md`. Claude reviewed the plan, and the watcher cleared it with amendments at 06:48 and 06:54. The owner approved gVisor on 23 October.

Keep countries independent and give each venue its own sandbox, namespace and disk. [Production design §3](../specs/2026-10-22-cloud-production-deployment-design.md#3-what-this-design-corrects-in-the-existing-proposals) · [§5](../specs/2026-10-22-cloud-production-deployment-design.md#5-placing-venues-and-moving-them-before-machines-get-hot)
Use the existing disposable kind country-cell topology and support manifests. Keep this workload cluster-local, with no customer access.
[Local rehearsal](../../local-deployment.md#rehearse-a-pinned-account-release) · [Local manifests](../../../deploy/kubernetes/local-checks.yaml)
Out of scope are provider resources, customer data, fiscal changes, a production release, control-plane changes, Cloud account onboarding, handover, backups, moves and deployment automation.

## Build

- Start with one failing check in `deploy/kubernetes/render.test.mjs`. Read the manifest from disk and assert one Waitron replica, the pod’s `RuntimeClass` pointing to `runsc`, and one claim mounted at the Waitron state directory.
  Check that the Service stays inside the cluster and the pod has no host networking or host ports.
- Run `node --test --test-name-pattern='local hosted venue' deploy/kubernetes/render.test.mjs`. See the new case fail for the missing workload, then see that same case pass after adding it.
- Add `deploy/kubernetes/hosted-venue-local.yaml`, an opt-in JSON manifest list like `local-checks.yaml`. Declare the `runsc` RuntimeClass and the `hosted-venue-local` namespace with one StatefulSet and its headless Service.
  Use one `ReadWriteOnce` disk claim that the StatefulSet reattaches to the replacement pod, and an HTTPS readiness probe on `/health`. [StatefulSet storage](https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/#stable-storage)
- Mount the claim at `/var/lib/waitron/state` with write access for Waitron’s UID and GID 10001. Set `WAITRON_HTTP_PORT=8443`, disable the port-80 landing listener, and give shutdown 30 seconds before Kubernetes ends it. Deny outgoing connections with a NetworkPolicy and allow HTTPS requests from the cell namespace.
- Build the `runtime` target of Waitron’s `deploy/Dockerfile` in a clean checkout at `cd3ae745c950964e2c6cf6fb8c4ef36ea619da59`. Record the image configuration digest, load the commit-tagged image into kind and set `imagePullPolicy: Never`.
  Keep the image’s `node /app/node-entry.js` entrypoint.
- Use `WAITRON_ENV=preproduction` and the existing demo `/setup-api/provision` request in Waitron’s `apps/server/src/boot.test.ts` and `apps/server/src/testing/boot-harness.ts`.
  Set a distinctive synthetic legal name and an `example.test` address. Leave the AEAT certificate, Cloud origin and SMTP settings unset. Wait for the setup’s requested restart before taking the baseline.
  The D112-S receipt at `~/waitron-campaign-g/receipts/d112-s-paired-20261204/result.md` used this source pin and a disposable stamp for production mode. The demo path uses the unstamped image.
- Add the synthetic provisioning request and the build, apply, check and cleanup commands to `docs/local-deployment.md`. Update D115 under D88 hosting in `docs/backlog.md` with the result and remaining work.

## One Linux cluster run

Run the Waitron image build and the cluster separately under the test-box lock, each within an hour on 4 cores and 7.7 GB. Neither run touches `/opt/waitron`.
Pass only if both pods run the recorded image through `runsc` and return HTTP 200 from Waitron’s `/health` after demo setup. The cell’s pods stay ready throughout, and a connection from Waitron to an address outside the cluster fails while the same address answers the client.
The first pod must shut down cleanly. The pod UID must change, the claim UID and bound volume must match, and the saved synthetic legal name must match the value entered at setup.

1. Use one kind cluster with the support pod from `local-checks.yaml` and the account Deployment in one `waitron-cloud-es` cell namespace. Use the cluster’s explicit kubeconfig and a network plugin that enforces NetworkPolicy. Pin and verify gVisor downloads for Linux and configure `io.containerd.runsc.v1` inside the owned kind node. Run the upstream `dmesg` smoke check there. [gVisor containerd setup](https://gvisor.dev/docs/user_guide/containerd/quick_start/)
2. Apply the manifest to that cluster. From a temporary client pod, use the Waitron pod IP even before readiness. Use `curl --resolve` for the Waitron certificate name `waitron.local` and get the CA with `kubectl exec` reading `/var/lib/waitron/state/tls/ca.crt`. Provision the demo once, then wait for readiness and save the HTTPS `/health` result.
3. Record the pod and claim UIDs (Kubernetes object IDs), volume and sandbox ID. Match that sandbox to a live `containerd-shim-runsc-v1` and resolve the pod’s runtime image reference to the recorded image digest. Confirm the node’s claim directory contains `venue/venue.db`. Read `taxpayer.legal_name` in the Waitron container with `node:sqlite` opened read-only.
4. Follow the old pod’s logs while deleting it normally. Require `server.shutdown_complete` before the grace period expires. Wait for a new pod UID and readiness and repeat the image, sandbox, claim, database and HTTPS checks without provisioning again.
   Record the results in the PR and remove only the disposable resources you created.

## Size and follow-ups

Estimate 75–100 lines of manifests, 25–35 of tests and 40–60 of docs. Use the documented commands for the Linux run.
Allow 40 minutes for manifests and test, 70 for image and Linux run, and 55 for docs, review and opening the PR (2 hours 45 minutes).
Still open are production runtime and network isolation qualification, placement and moves, release and account integration, backups and recovery, and controlled or emergency handover with jointly accepted formats and separate build authority.
Replace the hand-written manifest when the P6 renderer produces hosted venue workloads.
[Production design §9](../specs/2026-10-22-cloud-production-deployment-design.md#9-replace-a-venue-server-through-the-selected-handover-scenario) · [Deployment plan P6](2026-10-22-cloud-production-deployment.md#order) · [First hosted venue rehearsal](2026-11-30-d115-first-hosted-venue.md) · [Hosted venue design](../specs/2026-10-21-cloud-hosted-venue-design.md)
