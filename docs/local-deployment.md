# Run the complete Cloud stack locally

Starting each Cloud process by hand hides the order in which configuration, PostgreSQL,
migrations and workers become usable. The local Compose stack makes that order explicit.
It gives you one command for the implemented control plane and keeps every published port
on your own machine.

This stack is for development and deployment rehearsal. It does not create a public Cloud
service or model production secret custody.

The optional `translation` profile adds a menu-translation worker. It is absent from the
default stack and receives the provider key separately from the account service. Follow the
[translation worker guide](../packages/translation/README.md#run-the-worker-locally) for the
Compose command and account switch. Keep it off until the release gates pass.

## Start with empty local state

You need Docker with Compose, pnpm 9.15 and a GitHub package token that can read the private
`@waitron-io` packages. Export the token in your current shell so Docker BuildKit can use it
without copying it into the image:

```sh
export NODE_AUTH_TOKEN="$(gh auth token)"
pnpm local-stack:up
```

The command builds one Cloud image, creates the private local configuration, waits for
PostgreSQL and Mailpit, applies all migrations, starts the API and workers, and waits for
the API, storage and gateway to become healthy. It returns non-zero if bootstrap,
migration, a long-running process or a health check fails.

Open the account portal at [http://localhost:3000](http://localhost:3000) and captured mail
at [http://localhost:8125](http://localhost:8125). Check the whole process set with:

```sh
pnpm local-stack:status
curl --fail http://localhost:3000/api/health/live
curl --fail http://localhost:3000/api/health/ready
```

Before testing password sign-in on a new browser, configure `CLOUD_FACTOR_POLICY`
as shown in the [authenticator guide](authenticator-app.md#configure-a-local-account-worker).
The stack has no default policy: without it, a required email step refuses sign-in with `503 temporarily_unavailable`.
Direct passkey sign-in and password-only sign-in from an already recognised browser remain available.
After a password reset forgets every browser, a password-only account needs that policy restored before it can sign in.

Use `localhost` for the API probes. The server rejects a different `Host` authority, even
when it resolves to the same loopback interface.

## Review country repair proposals

Create a synthetic operator account through the local portal’s sign-up page and
finish verification with the link captured in Mailpit. Signup also creates a
synthetic customer organisation; that membership supplies no operator permission.
Sign in and read your account UUID from the same-origin session endpoint:

```js
await (await fetch('/api/account/session')).json()
// {accountId: "11111111-1111-4111-8111-111111111111", expiresAt: "…", email: "you@example.test"}
```

Export `CLOUD_OPERATOR_ACCOUNT_ID` in your shell using that `accountId`, then
recreate only the account service so it receives the setting:

```sh
export CLOUD_OPERATOR_ACCOUNT_ID=11111111-1111-4111-8111-111111111111
docker compose --env-file deploy/local-stack/local.env up -d --no-deps --force-recreate account
```

Visit `/operator/actions`; if you are signed out, sign in to return to this page. Only the
configured signed-in account can inspect, propose and decide repairs.
An absent or empty setting denies every account; an uppercase or invalid UUID refuses account
server startup. Customer ownership, support permissions and worldwide admin
sign-in grant no country operator access. Choosing a real production operator
remains an operating decision.

Each catalogue entry shows its policy and **Execution unavailable**. The two initiation
exceptions concern a failed Cloud workload restarted in place and the start of
failed-machine replacement. They grant no hosted writer authority. Real execution remains unavailable. The separate [LAN action demo](test-cloud.md#rehearse-synthetic-cloud-actions) can stop or restart only its own synthetic workload. Routine
workers keep their existing rules. A saved pending proposal queues one encrypted
notice for the configured operator’s verified email, even when venue alerts are
off. The local Mailpit adapter sends a link to this list without proposal details
or approval authority. The history shows delivery failures; provider transports
refuse these notices.

To rehearse a decision, enter `synthetic-incident-1` as the incident ID,
`synthetic-cell` as the cell and `synthetic-worker` as the target. Choose **Drain a
machine** and describe a synthetic repair and its evidence. Select **Save proposal**
and complete the existing fresh sign-in check if prompted, then save again. Review
the saved target, proposal and evidence before choosing **Approve this proposal**
or **Reject this proposal**. Both saving and deciding require the configured operator,
a current session and the ten-minute fresh sign-in window.

Pending proposals wait indefinitely. An exact approval lasts fifteen minutes from
its saved decision; refreshing or retrying never extends it. Changing any binding
under the same incident ID saves a new pending version and supersedes the earlier
one. Replaying an old observation returns its original record without reviving it.
Use a new incident ID to propose a previously superseded repair as a new attempt.
After a lost reply, refresh to read the saved decision before trying again. The page
shows all pending proposals plus the latest fifty history entries. No decision runs a repair.
The [store tests](../packages/registration/test/cloud-action-store.test.ts) cover
these local database boundaries; they do not qualify real services or providers. See the [incident procedure](incident-response.md#restore-verify-and-close)
for the private write-up and backlog step after a repair.


## Rehearse a pinned account release

Use one disposable kind cluster with the Flux source and Kustomize controllers.
Give each of two namespaces its own account service and PostgreSQL database.
Keep the operator account, action history and Mailpit worker in the second cell
so you can approve a proposal while the first cell's database is stopped.
D675 needs a fresh rehearsal database. Earlier runs recorded readiness alone.
Run one watcher per rehearsal.

Put the baseline and candidate on a reviewed branch in an owned bare Git
repository. Each commit contains `release.json` with `sourceCommit` and the
digest-pinned `image`. Put the account Deployment and Service in the `account/`
directory as JSON manifests. List them in `account/kustomization.yaml`, using
JSON with the Kustomize API version, kind and resource list. Serve the repository
to Flux through a read-only Git mirror inside the disposable cluster. Apply
`deploy/kubernetes/release-rbac.yaml` in each namespace and render
`deploy/kubernetes/release-local.yaml` with the mirror URL, reviewed branch,
baseline commit and cell namespace. Wait for both account Deployments to be
ready at the baseline.

Run the first account Deployment with `deploy/test-cloud/runtime.mjs account`.
Reuse the support roles in `deploy/kubernetes/local-checks.yaml` for that namespace.
Use `deploy/test-cloud/proxy.cfg` so the HTTPS proxy forwards to the Flux-managed
`account` Service. Give the account process the local factor policy used by
`scripts/test-cloud-integration.mjs` so it can issue fresh sign-in challenges.
Build the native venue from the streamed verifier pin with
`node scripts/build-backup-verifier.mjs --streamed` and use the integration
fixture's disposable backup directory for its signed snapshot journey.

Put `country`, the absolute bare `repository` path and `releaseBranch` in an
owner-only JSON file. Add a `watch` object with `enabled: true`, the loopback
`databaseUrl` of the operator's cell, `operatorAccountId`, the local stack's
`email` key configuration and `mirrorUrl`. In `watch.cells`, list the first cell
then the second. Give each its namespace as `name` and an absolute `kubeconfig`
with its own `release-dispatch` token. Check that the first token can patch its own
`gitrepository/release` and receives a denial in the second namespace.

Give the first cell a `health` object so the watcher can measure the released
services. Set `accountPort`, `mailPort` and `gatewayPort` to the loopback forwards
for its HTTPS account proxy, Mailpit and staff gateway. Set `caFile` to the absolute
path of its test CA certificate. Wait for readiness through the HTTPS proxy before
creating synthetic accounts.

Use the paired venue's `venueId`, the full Docker ID in `venueContainer` and the
native staff availability response in `expectedAvailability`. Give `observer`
and `owner` their own `example.test` account email and password. Add the backup
owner's `authenticatorSecret` so its sign-in can complete when mail delivery is
stopped. Keep those values in the owner-only file with the rest of the rehearsal
configuration.

```sh
node scripts/country-release.mjs publish "$release_config" "$candidate_commit"
node scripts/country-release.mjs watch "$release_config" "$candidate_commit"
```

Open `/operator/actions` as the local operator. Check the first proposal's
candidate and installed commits before approving it. Rejection closes that
release for the cell. An unused approval expires after 15 minutes, then the
watcher can propose a new attempt. Look for its effect ID
on the first Flux source, its applied revision on the first Flux Kustomization
and the candidate image on the account Deployment. Restart the first cell's
port-forward if it ended during the Deployment roll. Restarting the command reconciles
the saved effect. After a database connection failure, restore that connection
and restart the same command.

When Kubernetes refuses the patch, the operator action shows the hold and
its reason. Correct the cause and review the **Resume a release** action. Its
approval rearms the release. Approve the new cell action separately to apply
the release. After a second-cell refusal, the first cell must complete a fresh
24-hour health window before the watcher offers the retry.

Read the watcher output after the first cell applies the release. A sample signs
in with a fresh Mailpit challenge, checks the paired venue's staff route through
the gateway and publishes a signed backup that the owner can list. Look for each
result on the same line.

```json
{"cell":"first","signIn":true,"remoteAccess":true,"backup":true}
```

The watcher automatically offers the second cell after 24 hours of fresh,
passing samples. It checks the window again before applying the release.
A failed check holds expansion and the watcher offers **Resume a release**.
Wait for the service to recover before approving the resume. If the check is
still failing, the next sample holds the release again. Approve the next-cell
action when the new health window passes. If you reject a cell action or a
resume, start a rehearsal with a fresh database.

Stop mail delivery, the private venue peer and storage separately to see each
check fail. For each stop, record the first cell's outcome and confirm the
second cell is still on its baseline before teardown.

## Rehearse a hosted venue restart

Run two synthetic venues in one local Spain cell. Each venue has its own
namespace and storage claim. You reach them from a client pod inside the cell.

Use a disposable Linux kind 0.31.0 cluster with one Kubernetes 1.34.3 node and
its default storage and networking. Install gVisor `release-20261130.0` in the
node and register `io.containerd.runsc.v1` as `runsc`. [gVisor setup](https://gvisor.dev/docs/user_guide/containerd/quick_start/)

Build from Waitron `cd3ae745c950964e2c6cf6fb8c4ef36ea619da59` in a separate
test-box session and save the image configuration digest. gVisor needs the
image’s `NET_BIND_SERVICE` to start Node, even on port 8443.

```sh
docker build --target runtime -f deploy/Dockerfile \
  -t waitron-local:cd3ae745c950964e2c6cf6fb8c4ef36ea619da59 .
```

From the Cloud branch, set `cluster` to a fresh cluster name, `kubeconfig`
to its file and `cloud_source` to a checkout at `6e9157531924bb4a0df4d930f9818cad4a0d121e`.
Use the same GitHub package access as the local stack.

```sh
k() { kubectl --kubeconfig "$kubeconfig" "$@"; }
cell=waitron-cloud-es
node="$cluster-control-plane"
cloud_image="waitron-cloud-local-stack:$cluster"
waitron_image=waitron-local:cd3ae745c950964e2c6cf6fb8c4ef36ea619da59
render() { node deploy/kubernetes/render-hosted-venue.mjs "$1"; }
LOCAL_STACK_IMAGE_TAG="$cluster" docker compose --project-directory "$cloud_source" build account
kind load docker-image --name "$cluster" "$cloud_image" "$waitron_image"
render local | node -p 'JSON.stringify(JSON.parse(require("fs").readFileSync(0)).items.find(x => x.kind === "RuntimeClass"))' |
  k apply -f -
k run check-gvisor --image=busybox:1.37.0 --restart=Never \
  --overrides='{"spec":{"runtimeClassName":"runsc"}}' --command -- sleep 180
k wait pod/check-gvisor --for=condition=Ready --timeout=90s
k exec check-gvisor -- dmesg | grep 'Starting gVisor'
k delete pod check-gvisor
k create namespace "$cell"
CLOUD_SOURCE="$cloud_source" CLOUD_IMAGE="$cloud_image" node --input-type=module <<'JS' | k -n "$cell" apply -f -
import { readFileSync } from 'node:fs';
const { items } = JSON.parse(readFileSync(`${process.env.CLOUD_SOURCE}/deploy/kubernetes/local-checks.yaml`, 'utf8')
  .replaceAll('CLOUD_IMAGE', process.env.CLOUD_IMAGE));
const postgres = items.find(item => item.kind === 'Service' && item.metadata.name === 'postgres');
const cloud = items.find(item => item.kind === 'Pod' && item.metadata.name === 'cloud');
const account = cloud.spec.containers.find(container => container.name === 'account');
cloud.spec.containers = cloud.spec.containers.filter(container => ['storage', 'mailpit'].includes(container.name));
cloud.spec.volumes = cloud.spec.volumes.filter(volume => volume.name !== 'proxy');
const deployment = { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'account' }, spec: {
  replicas: 1, selector: { matchLabels: { app: 'account' } }, template: {
    metadata: { labels: { app: 'account' } }, spec: { volumes: cloud.spec.volumes.filter(volume => volume.name === 'config'), containers: [account] },
  },
} };
console.log(JSON.stringify({ apiVersion: 'v1', kind: 'List', items: [postgres, cloud, deployment] }));
JS
k -n "$cell" wait pod/cloud --for=condition=Ready --timeout=180s
k -n "$cell" rollout status deployment/account --timeout=180s
cell_ready() {
  k -n "$cell" get pods -l 'app in (cloud,account)' -o json | node -e '
    const pods = JSON.parse(require("fs").readFileSync(0)).items
      .sort((a, b) => a.metadata.name.localeCompare(b.metadata.name));
    if (pods.length !== 2) process.exit(1);
    for (const pod of pods) {
      const ready = pod.status.conditions.find(condition => condition.type === "Ready");
      if (ready?.status !== "True") process.exit(1);
      console.log(pod.metadata.uid, ready.lastTransitionTime);
    }'
}
cell_ready > cell-before.txt
k -n "$cell" run venue-client --image="$cloud_image" --image-pull-policy=Never --restart=Never --command -- sleep 1200
k -n "$cell" wait pod/venue-client --for=condition=Ready --timeout=90s
for key in local annex; do render "$key" | k apply -f -; done
```

Save this as `demo.json`. Run the setup commands once with `key=local` and
once with `key=annex`. Setup works at the pod IP while `/health` is 503.
Wait for the CA file check to succeed before copying each venue's certificate.

```json
{"mode":"demo","venue":{
  "country":"ES","taxId":"60000009R","legalName":"Sandbox D115 local SL","taxpayerDomicile":"Calle Fiscal 8, 28013 Madrid",
  "name":"Main room","fiscalTerritory":"ES-common","invoiceLocales":["es-ES"],"addressLine1":"Calle Mayor 1",
  "addressLine2":null,"postalCode":"28013","city":"Madrid","province":"Madrid","timeZone":"Europe/Madrid",
  "dayCutover":"05:00","seriesCode":"A","fullSeriesCode":"FF","correctiveSeriesCode":"R",
  "admin":{"displayName":"Administrator","pin":"1234","password":"dashPass123","email":"admin@example.test"}
}}
```

```sh
venue="hosted-venue-$key"
k -n "$venue" wait pod/venue-0 --for=create --timeout=45s
k -n "$venue" wait pod/venue-0 --for=jsonpath='{.status.phase}'=Running --timeout=120s
k -n "$venue" exec venue-0 -- test -s /var/lib/waitron/state/tls/ca.crt
k -n "$venue" exec venue-0 -- cat /var/lib/waitron/state/tls/ca.crt |
  k -n "$cell" exec -i venue-client -- sh -c 'cat > "/tmp/$1-ca.crt"' sh "$key"
https() {
  local pod_ip
  pod_ip=$(k -n "$venue" get pod venue-0 -o jsonpath='{.status.podIP}')
  k -n "$cell" exec -i venue-client -- curl --fail --silent --show-error \
    --cacert "/tmp/$key-ca.crt" --resolve "waitron.local:8443:$pod_ip" "$@"
}
node -e 'const demo = JSON.parse(require("fs").readFileSync("demo.json"));
  demo.venue.legalName = "Sandbox D115 " + process.argv[1] + " SL";
  console.log(JSON.stringify(demo))' "$key" |
  https --max-time 95 -H 'content-type: application/json' --data-binary @- https://waitron.local:8443/setup-api/provision |
  node -p 'const {provisioned, restarting} = JSON.parse(require("fs").readFileSync(0)); ({provisioned, restarting})'
```

Both flags should be `true`. Provisioning can take longer with the demo's
half-core CPU cap. The 95-second timeout applies to this setup request.
Wait for both containers to restart, then set `key` and `venue` for each one and
save these results. Expect HTTPS
200, the image configuration digest you built, and the legal name you set.

```sh
k -n "$venue" wait pod/venue-0 --for=condition=Ready --timeout=120s
https -o /dev/null -w '%{http_code}\n' https://waitron.local:8443/health
k -n "$venue" get pod venue-0 -o jsonpath='{.metadata.uid} {.status.containerStatuses[0].imageID}{"\n"}'
k -n "$venue" get pvc state-venue-0 -o jsonpath='{.metadata.uid} {.spec.volumeName}{"\n"}'
pv=$(k -n "$venue" get pvc state-venue-0 -o jsonpath='{.spec.volumeName}')
k get pv "$pv" -o jsonpath='{.spec.claimRef.namespace} {.spec.capacity.storage}{"\n"}'
disk=$(k get pv "$pv" -o jsonpath='{.spec.hostPath.path}{.spec.local.path}')
printf '%s\n' "$disk"
docker exec "$node" test -s "$disk/venue/venue.db"
k -n "$venue" exec venue-0 -- node -e '
  const {DatabaseSync} = require("node:sqlite");
  const db = new DatabaseSync("/var/lib/waitron/state/venue/venue.db", {readOnly: true});
  console.log(db.prepare("select legal_name from taxpayer").get().legal_name)'
image_ref=$(k -n "$venue" get pod venue-0 -o jsonpath='{.status.containerStatuses[0].imageID}')
docker exec "$node" crictl inspecti "$image_ref" |
  node -p 'JSON.parse(require("fs").readFileSync(0)).status.id'
sandbox=$(docker exec "$node" crictl pods --namespace "$venue" --name venue-0 --state Ready -q)
docker exec "$node" ps -eo args= | grep containerd-shim-runsc-v1 | grep -F "$sandbox"
cell_ready > cell-after.txt
diff -u cell-before.txt cell-after.txt
```

The claims have the same name, `state-venue-0`, in different namespaces.
Check that their IDs, bound volumes and backing paths differ and that each
path contains its own database. The default local storage provisioner backs
each volume with a directory on the kind node. The rehearsal used
`fallocate -l 1073741825 "$probe"` on a temporary file in one of those
directories. The allocation succeeded with a 1 GiB claim. The rehearsal removed
the probe file. Qualify production storage limits separately.

Set `node_network` to your kind node’s Docker network. Start a listener on
that network, outside Kubernetes. The cell client should connect. Both venues
should time out. Expect `annex` to time out on `local`'s HTTPS port too.
Either venue's network policy can account for that timeout. Wait for the
listener to print `listening` before probing it.

```sh
listener="$cluster-egress-check"
docker run --rm -d --name "$listener" --network "$node_network" --entrypoint node "$waitron_image" \
  -e 'require("node:net").createServer(s=>s.end()).listen(8443,"0.0.0.0",()=>console.log("listening"))'
docker logs "$listener"
outside_ip=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$listener")
probe='const s=require("node:net").connect(8443,process.argv[1]);
  s.on("connect",()=>{console.log("connected");s.destroy()});
  s.setTimeout(3000,()=>{console.log("timed out");s.destroy();process.exitCode=2})'
```

Keep that listener running for each round of network checks.

```sh
k -n "$cell" exec venue-client -- node -e "$probe" "$outside_ip"
k -n hosted-venue-local exec venue-0 -- node -e "$probe" "$outside_ip"
k -n hosted-venue-annex exec venue-0 -- node -e "$probe" "$outside_ip"
local_ip=$(k -n hosted-venue-local get pod venue-0 -o jsonpath='{.status.podIP}')
k -n hosted-venue-annex exec venue-0 -- node -e "$probe" "$local_ip"
```

Reapply both renders and repeat the health, storage, data and network checks.

```sh
for key in local annex; do render "$key" | k apply -f -; done
```

All recorded IDs, volumes and names should match. Follow
`k -n hosted-venue-local logs -f venue-0 --tail=0` while you run
`k -n hosted-venue-local delete pod venue-0` from another terminal. Look for
`server.shutdown_complete`, wait for the replacement pod to exist and repeat
the checks for both venues. Only `local` gets new pod and sandbox IDs. The
cell pods’ Ready status and transition times should still match the saved values.

To remove one demo early, delete its namespace. Both renders include the
shared `runsc` runtime, which the other demo needs when its pod starts.
Stop the listener with `docker stop "$listener"` and remove the whole
disposable cluster with `kind delete cluster --name "$cluster"` to remove the
shared `runsc` runtime and both volumes. Remove the image tags you built
with `docker image rm "$waitron_image" "$cloud_image"`.

## Rehearse hosted venue placement by busy hours

Use the [same pinned Linux kind and Waitron versions](#rehearse-a-hosted-venue-restart)
in a fresh cluster. This example stops at running pods and bound disks, before
venue setup. Save this kind configuration as `placement-kind.yaml` and create
the cluster with `--config placement-kind.yaml` and a dedicated `--kubeconfig`.
Install the same gVisor release on both workers and load the pinned Waitron image
with `kind load docker-image` as in the restart rehearsal.

```yaml
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
nodes:
- role: control-plane
- role: worker
- role: worker
containerdConfigPatches:
- |-
  [plugins."io.containerd.cri.v1.runtime".containerd.runtimes.runsc]
    runtime_type = "io.containerd.runsc.v1"
```

Set `kubeconfig` to the new cluster's file. Use Bash with `set -euo pipefail`.
Read worker hostnames at the start and save each assignment from Kubernetes after
its pod starts. Use those assignments when you render the next venue.
The example repeats the same hourly loads on each of seven days. Positive sample
loads mark busy hours. Each worker has capacity 10 and keeps 2 spare every hour.
That sample capacity drives placement. Kubernetes separately checks that the
chosen worker has half a CPU core and 768 MiB of memory available for each demo.

```bash
k() { kubectl --kubeconfig "$kubeconfig" "$@"; }
workers=$(k get nodes -l '!node-role.kubernetes.io/control-plane' -o json)
placement() {
  WORKERS="$workers" node --input-type=module - "$@" <<'JS'
const [venueKey, ...assignments] = process.argv.slice(2);
const workers = JSON.parse(process.env.WORKERS).items.map(node => node.metadata.labels['kubernetes.io/hostname']);
const samples = { cafe: [8, 6], local: [18, 1], annex: [18, 2], fourth: [18, 8] };
const profile = key => Array.from({ length: 168 }, (_, hour) => hour % 24 === samples[key][0] ? samples[key][1] : 0);
const existing = assignments.map(assignment => {
  const [venueKey, worker] = assignment.split('=');
  return { venueKey, worker, profile: profile(venueKey) };
});
console.log(JSON.stringify({ workers, existing, profile: profile(venueKey), capacity: 10, spareRoom: 2 }));
JS
}
snapshot() {
  local ns="hosted-venue-$1"
  k -n "$ns" get pod venue-0 -o jsonpath='{.metadata.namespace} {.metadata.uid} {.spec.nodeName}{"\n"}' &&
    k -n "$ns" get pvc state-venue-0 -o jsonpath='{.metadata.uid} {.status.phase} {.spec.volumeName}{"\n"}'
}
assignments=()
for key in cafe local annex; do
  placement "$key" "${assignments[@]}" > "$key-placement.json"
  node deploy/kubernetes/render-hosted-venue.mjs "$key" "$key-placement.json" > "$key.json"
  k apply -f "$key.json"
  venue="hosted-venue-$key"
  k -n "$venue" wait pod/venue-0 --for=create --timeout=45s
  k -n "$venue" wait pod/venue-0 --for=jsonpath='{.status.phase}'=Running --timeout=120s
  pod_node=$(k -n "$venue" get pod venue-0 -o jsonpath='{.spec.nodeName}')
  worker=$(k get node "$pod_node" -o jsonpath='{.metadata.labels.kubernetes\.io/hostname}')
  selected_worker=$(k -n "$venue" get pod venue-0 -o jsonpath='{.spec.nodeSelector.kubernetes\.io/hostname}')
  test -n "$selected_worker"
  test "$worker" = "$selected_worker"
  test "$(k -n "$venue" get pod venue-0 -o jsonpath='{.spec.runtimeClassName}')" = runsc
  test "$(k -n "$venue" get pvc state-venue-0 -o jsonpath='{.status.phase}')" = Bound
  volume=$(k -n "$venue" get pvc state-venue-0 -o jsonpath='{.spec.volumeName}')
  disk_worker=$(k get pv "$volume" -o jsonpath='{.spec.nodeAffinity.required.nodeSelectorTerms[0].matchExpressions[0].values[0]}')
  test "$disk_worker" = "$worker"
  printf '%s runs on %s with disk %s\n' "$key" "$worker" "$volume"
  for assignment in "${assignments[@]}"; do
    earlier=${assignment%%=*}
    snapshot "$earlier" | diff -u "$earlier-state.txt" -
  done
  snapshot "$key" > "$key-state.txt"
  assignments+=("$key=$worker")
done
placement fourth "${assignments[@]}" > fourth-placement.json
if node deploy/kubernetes/render-hosted-venue.mjs fourth fourth-placement.json > fourth.json; then
  exit 1
fi
test ! -s fourth.json
refused_namespace=$(k get namespace hosted-venue-fourth --ignore-not-found -o name)
test -z "$refused_namespace"
```

Expect `cafe` on the first worker by hostname and `local` on the other worker.
Expect `annex` to join `cafe`. Joining `local` would have a lower peak, but both
venues are busy at 18:00. The commands check that each pod and its disk use the
selected worker and that the pod uses `runsc`. They compare the earlier pod IDs
and workers, disk claim IDs, bound status and volume names with the saved values.
The fourth venue would exceed the hourly limit on both workers. Keep
each saved manifest for reapply and delete the disposable cluster when you finish.

## Rehearse isolation between hosted venues

Put two synthetic venues on the same worker to check the boundaries they share.
Each venue should see its own disk and receive HTTPS from the cell client.
While one venue uses its CPU allowance, the other should keep answering
`/health`. Check that both are Ready afterward. This rehearsal covers the
disposable local cluster. Production sizing and isolation need their own checks.

### Put both venues on one worker

Start with the [local restart rehearsal](#rehearse-a-hosted-venue-restart) and
the [kind configuration for placement](#rehearse-hosted-venue-placement-by-busy-hours).
Keep one control plane and one worker. Use kind 0.31.0, Kubernetes 1.34.3 and
gVisor `release-20261130.0`. Create a fresh Docker network for the cluster and
pass its name as `KIND_EXPERIMENTAL_DOCKER_NETWORK` to kind. Add this to the kind
configuration and use a dedicated kubeconfig. Omit `kind create cluster --wait`
because the nodes need the network plugin before they can become Ready.

```yaml
networking:
  disableDefaultCNI: true
  podSubnet: 10.244.0.0/16
```

Use Calico v3.33.1 to block pod connections to their own nodes across the
disposable cluster. The upstream manifest sets the action to `ACCEPT`. Set it
to `DROP` before installing Calico. Run these commands from the cluster's
working directory, with `k` using its dedicated kubeconfig.

```bash
curl -fsSL https://raw.githubusercontent.com/projectcalico/calico/v3.33.1/manifests/calico.yaml -o calico.yaml
printf '%s  %s\n' 3368e62807b949438842e31f46c9b6df741731b4c755d0a622dd062b2cb20495 calico.yaml | sha256sum -c -
python3 - <<'PY'
from pathlib import Path
manifest = Path('calico.yaml').read_text()
accept = '- name: FELIX_DEFAULTENDPOINTTOHOSTACTION\n              value: "ACCEPT"'
assert manifest.count(accept) == 1
Path('calico-local.yaml').write_text(manifest.replace(accept, accept.replace('ACCEPT', 'DROP')))
PY
k create -f calico-local.yaml
k -n kube-system rollout status daemonset/calico-node --timeout=240s
k -n kube-system rollout status deployment/calico-kube-controllers --timeout=120s
k wait node --all --for=condition=Ready --timeout=90s
```

Set `node` to the worker and install gVisor there. After loading the images,
wait for the system pods and volume provisioner. Then start the cell workloads
as in the restart guide and wait for them to be Ready.

```bash
k -n kube-system wait pod --all --for=condition=Ready --timeout=120s
k -n local-path-storage rollout status deployment/local-path-provisioner --timeout=120s
```

Use the placement example with `local` and `annex` only. Render each onto the
one worker, then use the restart guide to provision both demos and copy their
certificates into the cell client. Check the worker and the bound volume for
each venue. Run the cell client on that worker too, using
`--overrides="{\"spec\":{\"nodeName\":\"$node\"}}"` when you start it.
Kubernetes reserves half a CPU core and 768 MiB of memory for each demo because
the template sets those limits and Kubernetes gives the requests the same
values. Check that the worker fits both reservations alongside the other workloads.

### Check the mounted disks

Record the claim and volume name for each namespace. From the worker, put
`local-marker` in the local venue's backing directory and `annex-marker` in
the annex venue's backing directory. Put the key in each file. Each container
should see one marker in its mounted state directory.

```bash
for key in local annex; do
  venue="hosted-venue-$key"
  peer=local
  if [ "$key" = local ]; then peer=annex; fi
  k -n "$venue" exec venue-0 -- sh -ec '
    state=/var/lib/waitron/state
    test "$(cat "$state/$1-marker")" = "$1"
    test ! -e "$state/$2-marker"
    test ! -e /var/run/secrets/kubernetes.io/serviceaccount
  ' sh "$key" "$peer"
done
```

Use `crictl pods` on the worker to find each sandbox. Match it to a separate
`containerd-shim-runsc-v1` process. Use `crictl inspect` on each Waitron
container to confirm the state mount points at its own backing directory and
that the peer's backing path and a service account token mount are absent.

### Check which connections the policy permits

Start with the listener on the disposable kind Docker network from the restart
rehearsal. Create a temporary ordinary ClusterIP Service on HTTPS for each venue.
The headless Service already in each venue resolves directly to its pod IP.
Confirm that address from the cell client and use its copied CA certificate to
verify an HTTPS 200 on `/health` for each venue.

```bash
for key in local annex; do
  k -n "hosted-venue-$key" expose pod venue-0 --name=isolation-peer --port=8443 --target-port=8443
done
```

From each venue container, try TCP connections to the following live targets.
Use the cell client or a node-side client to confirm each target answers
before and after the venue attempts.

| Target | Live address to check |
| --- | --- |
| Peer Waitron | The peer pod and temporary Service, both on 8443 |
| Cell storage | Its pod and its node's published ports 8333 and 8444 |
| Cluster DNS | A CoreDNS pod in `kube-system`, TCP port 53 |
| Nodes | A temporary listener on each kind node's own IP |
| Kubernetes API | The API Service and the direct endpoint reported by Kubernetes |
| Outside the cluster | The listener on the disposable kind Docker network |
| Mock metadata address | A temporary listener on `169.254.169.254:80` on the disposable control plane |

Run the restart guide's Node probe with the chosen target and port. Change
its `connect` call to `connect(Number(process.argv[2]), process.argv[1])`,
keep its 3-second timeout, and wrap `kubectl` with an 8-second deadline.
For example, set `target` to the worker's IP and `port` to the port where its
temporary listener is answering.

```bash
timeout -k 1s 8s kubectl --kubeconfig "$kubeconfig" -n hosted-venue-local \
  exec venue-0 -- node -e "$probe" "$target" "$port"
```

Keep the metadata fixture inside the owned cluster network. Before testing
it, confirm an exact worker route to the mock through the control plane and a
fallback blackhole route for that address. Read the mock's fixed reply from
the worker as the live control. Skip dialing the metadata address if either
route or the control is missing. This checks connectivity to a mock inside kind.

Each venue attempt must report a 3-second connection timeout within an
8-second command deadline. A successful connection fails the isolation check.
A refused connection, a missing live control or a command error invalidates the
check. Repeat the incoming check from a temporary pod with open egress in
`default` to each venue's HTTPS port. Both should time out while the cell
client can still connect.

### Measure one venue while the other is busy

Read `cpu.max`, `memory.max` and `memory.peak` from each pod's resource group on
the worker. With `uid` set to the pod's Kubernetes ID, the rehearsal used
`docker exec "$node" find /sys/fs/cgroup -type d -name "pod$uid"`. It found the
groups under `/sys/fs/cgroup/kubelet/kubepods` and recorded each peak. The
limits should read `50000 100000` for CPU and `805306368` bytes for memory.

From the cell client, time 20 certificate-verified HTTPS requests to annex's
`/health`, one per second. Use curl's `%{time_total}` so the measurement
includes the connection and response and excludes the `kubectl exec` setup.
Allow one second per request and record the status and duration without retries.
Set `annex_ip` to annex's pod IP for this request.

```bash
k -n "$cell" exec venue-client -- curl --fail --silent --show-error \
  --max-time 1 --cacert /tmp/annex-ca.crt \
  --resolve "waitron.local:8443:$annex_ip" --output /dev/null \
  --write-out '%{http_code} %{time_total}\n' https://waitron.local:8443/health
```

On the four-core Linux worker used for the rehearsal, run a 35-second CPU load
in the local venue with four busy threads. From another terminal, take 20
health samples starting five seconds after `load started`. Read `cpu.stat`
from the local pod's resource group just before and after the loaded samples.

```bash
k -n hosted-venue-local exec venue-0 -- node -e '
  const {Worker} = require("node:worker_threads");
  for (let i = 0; i < Number(process.argv[1]); i++) {
    new Worker("while (true) {}", {eval: true});
  }
  setTimeout(() => process.exit(), 35_000);
  console.log("load started");
' 4
```

Sort each set of 20 responses by duration and compare the 19th-fastest response.
Divide the change in `usage_usec` by elapsed microseconds to get the local pod's
average CPU cores during the loaded samples. Record the change in `nr_throttled`,
each pod ID and restart count before and after the load, and the final Ready
status. Check the results against the [written pass rule](superpowers/plans/2026-12-04-d115-local-venue-isolation.md#pass-rule-for-the-first-run).

Remove the temporary listeners and clients, then delete the disposable cluster
and the image tags and Docker network you created for it.

The Calico results apply to the disposable kind cluster. The planned EKS cell
uses Amazon VPC CNI, the plugin that connects pods to the AWS network. Its
network policy enforcement is off by default, and the cell template leaves
that default in place. Qualify every production network boundary, including
venue-to-worker traffic, with the EKS networking design.
[Cell template](../deploy/aws/modules/cell/main.tf) · [EKS network policy defaults](https://docs.aws.amazon.com/eks/latest/best-practices/network-security.html)

## Verify a hosted demo backup in a fresh pod

Use a fresh Linux kind cluster named `d115-backup-<letters-or-digits>` and its own
kubeconfig. Set `cluster`, `kubeconfig` and `waitron_checkout` to that name, the
kubeconfig's absolute path and your Waitron checkout's absolute path. Build the two
images before you start the cell's client, which runs for 20 minutes. Export
`NODE_AUTH_TOKEN` from `gh auth token --hostname github.com` with package read
access. BuildKit takes the token as a secret.

Run this from the Cloud checkout. The Waitron source and the verifier descriptor
must match the hosted demo.

```sh
capture_image="${cluster}:capture"
verifier_image="${cluster}:verifier"
context=$(mktemp -d)
(
umask 022
revision=cd3ae745c950964e2c6cf6fb8c4ef36ea619da59
mkdir -p "$context/waitron/build" "$context/verifier"
git -C "$waitron_checkout" archive "$revision" | tar -xf - -C "$context/waitron"
seconds=$(git -C "$waitron_checkout" show -s --format=%ct "$revision")
(cd "$context/waitron" && node scripts/generate-hour-release.mjs --source "$revision" \
  --source-metadata "$revision:$seconds" > build/hour-release.json)
for file in container-entry.mjs waitron-verifier.ts waitron-verify-child.mjs verify-process.ts \
  verification-protocol.ts verification-transport.ts waitron-data-verify-child.mjs object-transfer.ts; do
  cp "packages/backups/src/$file" "$context/verifier/"
done
cp deploy/backup-verifier/Dockerfile "$context/"
cd "$context"
awk '/^WORKDIR \/verifier$/{exit} {print}' Dockerfile > Dockerfile.capture
docker build --secret id=npm_token,env=NODE_AUTH_TOKEN -f Dockerfile.capture -t "$capture_image" .
docker run --rm --network=none --entrypoint node "$capture_image" --input-type=module -e '
  import { currentBackupVerificationTarget } from "/waitron/apps/server/dist/backup-verification.js";
  console.log(JSON.stringify(currentBackupVerificationTarget()));' > verifier/target.json
docker build --secret id=npm_token,env=NODE_AUTH_TOKEN -t "$verifier_image" .
)
```

Follow the [local isolation setup](#put-both-venues-on-one-worker) through Calico,
`runsc`, the cell workloads and `venue-client`. After creating the cluster and
before installing Calico, put DNS and the local volume provisioner on the worker.
This keeps their calls to the Kubernetes API on a different node from the API
server while the pod-to-own-node block is active.

```bash
worker_placement='{"spec":{"template":{"spec":{"nodeSelector":{"kubernetes.io/hostname":"'"$cluster-worker"'"}}}}}'
k -n kube-system patch deployment/coredns --type=merge -p "$worker_placement"
k -n local-path-storage patch deployment/local-path-provisioner --type=merge -p "$worker_placement"
```

Add `--nodes "$cluster-worker"` when you load the cell and demo images. In the
command that renders the cell workloads, add these lines just after it defines
`account`.

```js
account.env.find(e => e.name === 'CLOUD_TEST_SERVICE_PLANS').value = '0';
cloud.spec.containers.find(c => c.name === 'storage').env.find(e => e.name === 'CLOUD_TEST_SERVICE_PLANS').value = '0';
```

This keeps the synthetic test grants active. Provision only `local`, with the
legal name `Sandbox D115 local SL`. Load the verifier image and run the rehearsal
from the Cloud checkout.

```sh
(
  trap 'KUBECONFIG="$kubeconfig" kind delete cluster --name "$cluster"' EXIT
  kind load docker-image --name "$cluster" --nodes "$cluster-worker" "$verifier_image" &&
    node scripts/rehearse-hosted-venue-backup.mjs \
      "$kubeconfig" "$cluster" "$capture_image" "$verifier_image"
)
```

The command stops the demo and archives a private copy of its disk. It re-seals
the copy with a test key, so the sealed state is synthetic. A test grant gives
this capture a synthetic venue ID and a storage prefix in the disposable bucket.
The command uploads and retrieves the archive under that prefix. Expect two
cross-prefix refusals with successful controls, a matching SHA-256 digest on the
download, `restore: passed/none`, and `corrupt: invalid/archive_digest_mismatch`.
Both fresh verification pods report `activation not_attempted`.
The [pass rule](superpowers/plans/2026-12-04-d115-local-venue-backup.md#pass-rule-before-the-first-run)
lists the evidence to keep. The exit trap deletes the disposable cluster and
removes the test bucket, credentials and venue disk. If the driver was forcibly
stopped, remove the private copy volume by the exact name the driver printed if
it still exists. Remove the disposable build context and its two image tags.
Starting a restored venue server needs the handover contract.

## Know what stays on your machine

### Inspect the test organisation plan

You can record a free or pretend-paid plan for an organisation without a billing
provider. This is an operator primitive for the separate
[LAN test deployment](superpowers/specs/2026-10-17-test-cloud-free-paid-design.md).
Service enforcement and that deployment are still being implemented. Keep the
deployment's plan flag off until every service boundary and the full integration
proof pass. Ordinary deployments keep their existing permissions and retention.

In an operator process inside the Cloud project, use its private database
configuration and explicitly set `CLOUD_TEST_SERVICE_PLANS=1` for the command:

```sh
CLOUD_TEST_SERVICE_PLANS=1 node packages/registration/src/organisation-plan-cli.ts show --organisation 11111111-1111-4111-8111-111111111111
```

For an existing organisation with no plan changes, the output is:

```json
{"organisationId":"11111111-1111-4111-8111-111111111111","plan":"free","revision":0,"changed":false}
```

Use that organisation's real ID to change its plan:

```sh
CLOUD_TEST_SERVICE_PLANS=1 node packages/registration/src/organisation-plan-cli.ts set --organisation 11111111-1111-4111-8111-111111111111 --plan paid
```

The first change returns `"plan":"paid","revision":1,"changed":true` in the
same JSON shape. Repeating it returns revision 1 with `changed:false`. Set
`--plan free` to change it back. Each actual change advances the organisation revision and each installation's
configuration revision once; the command prints its result only after the database
commits. A downgrade clears the three paid service configurations. In the opted-in
mode, backup permission and current machine replies now follow that policy; see
[backup plan checks](local-backups.md#exercise-test-free-and-paid-plans). Other service
boundaries and direct-storage withdrawal remain open, so keep deployment enforcement off.

Apply all migrations first. Missing or changed migration entries, unknown
organisations, invalid arguments and database failures return a non-zero exit
with `Organisation plan failed; check test mode, arguments, database and migrations`.
The command prints no database credentials. It does not create an organisation,
provision a service or enable fiscal operations. Plan eligibility alone never
replaces ownership, test-venue checks, consent or a service's release gate.

### Local service addresses

You can override the public settings in `deploy/local-stack/local.env` before starting the
stack. Every published port remains bound to `127.0.0.1`.

| Service | Default host address | Purpose |
| --- | --- | --- |
| Account API and portal | `127.0.0.1:3000` | Account UI, API and health |
| Optional operations collector | `127.0.0.1:9091` | Current status and metrics when enabled |
| PostgreSQL | `127.0.0.1:55432` | Local inspection and development |
| Mailpit SMTP | `127.0.0.1:1125` | Captured outbound mail |
| Mailpit UI | `127.0.0.1:8125` | Captured-mail browser |
| S3-compatible storage | `127.0.0.1:8333` | TLS local object storage |
| Gateway TLS | `127.0.0.1:8443` | Empty-route gateway listener |
| Gateway WireGuard | `127.0.0.1:51820/udp` | Empty-route tunnel listener |

Compose keeps state in four named volumes. `local-stack-config` contains generated private
keys, passwords, certificates and configuration. `local-stack-postgres`,
`local-stack-storage` and `local-stack-gateway` contain durable service state. Private files
are mode `0600` inside a mode-`0700` directory. They are generated once and reused. Do not
copy their values into `.env`, logs or source control.

The `bootstrap` and `migrate` containers should show `Exited (0)` in status output. They are
successful one-shot jobs, not failed services. The lifecycle command checks them separately
from the healthy long-running containers for this reason.

The `usage-reconciler` is a long-running worker. It reconciles immediately, then once
per minute by default. Set `CLOUD_USAGE_INTERVAL_MS` and `CLOUD_USAGE_BATCH_SIZE` in
the Compose environment to override the [bounded usage settings](usage-metering.md).
The process running is a startup check; use operations status to check whether its
scans are current. Repeated failures or stopping the service eventually make usage
freshness stale.

You can exercise this service in a disposable Compose project:

```sh
pnpm proof:scheduled-usage /tmp/cloud-scheduled-usage-receipt.json
```

The proof builds the local image and starts only bootstrap, PostgreSQL, migrations
and the usage worker. With a one-second interval and one event per source per pass,
it checks automatic reconciliation for separate organisations, stops the worker,
observes stale operations evidence at a two-second threshold, then restarts it to
catch up pending work. It then holds a PostgreSQL row lock on the final reconciliation
source, after earlier event writes have begun, and stops the service through Compose.
The version 2 receipt includes the observed lock, stop duration, container exit code,
unchanged event and freshness snapshots, and restart catch-up for two organisations.
A later pass must keep exactly one event for each installation, bound to its own
organisation and venue. An exit forced by Compose fails the proof even if it fits
the stop time limit.

The 2026-09-29 local run stopped the blocked service in 9,657 ms with
exit code 0, within its 15,000 ms grace period. Restart caught up both new organisations
in 5,003 ms, including Compose startup. All three previously committed events
survived, the blocked pass published nothing, and a subsequent pass kept five events
across five organisations. Extending both database deadlines to sixty seconds in a
disposable copy made the proof fail on exit code 137 after Compose forced the stop.
These measurements describe this local run, not a production shutdown guarantee.

The proof removes that project's containers, volumes, network and image on success
or failure, and checks for leftover resources. These short settings are for the proof;
they are not production targets.

## Collect operations evidence

Enable the optional collector when you want regularly refreshed status without running
workers or opening tenant data. Follow [Collect status in the local deployment](operations-status.md#collect-status-in-the-local-deployment)
for the commands, freshness fields and failure responses. The collector keeps its own
network endpoint through account API restarts and preserves the API's localhost authority
in its health requests. Set `COMPOSE_PROFILES=operations` for lifecycle commands if you want
startup and upgrade to include this opt-in service; the ordinary stack readiness check
still describes the core service set. Inspect `/status` separately for collection health.

Run `pnpm proof:operations-collection /tmp/cloud-operations-collection-receipt.json`
to create a separate disposable project. The rehearsal starts PostgreSQL, the account API
and the collector, then changes usage evidence from missing to current and stale. It
changes a migration digest, stops PostgreSQL, restores each dependency, restarts the
collector, and checks that failed collection never exports the old health metrics.
It also sends one unauthenticated account-session request and checks that its exact
refusal count increases across the account process and collector, keeping labels fixed.
It also proves the collector's PostgreSQL settings refuse a write. No worker runs during
this fixture, so collection itself cannot make the usage evidence fresh.

The version 1 receipt records the observed states, collection times, bounded metric-label
count, restart result and exact-project cleanup. The [2026-09-30 receipt](receipts/2026-09-30-operations-collection.json)
ran on clean commit `8d50f22eb9e85dc47c2285e9562334040cd1821b` with a one-second
collection interval. It observed 26 distinct metric label combinations across healthy
and degraded samples, rejected the changed migration digest and database outage without
exporting the previous readiness metric, recovered after each, and stopped with exit 0.
The read-only write probe was refused. Cleanup found zero project containers, volumes
and networks. These are local checks; they establish
neither production capacity nor alert thresholds, incident escalation or an availability
objective. The collector keeps no history and cannot report its own process failure.

## Stop, restart and upgrade

Stop the containers without deleting their volumes:

```sh
pnpm local-stack:down
```

Keep `NODE_AUTH_TOKEN` exported and run `pnpm local-stack:up` again to rebuild and restart
the same local identity and data.
Bootstrap is idempotent, and migrations run before any database consumer starts.

After changing or updating the Cloud source, use the explicit upgrade rehearsal:

```sh
export NODE_AUTH_TOKEN="$(gh auth token)"
pnpm install --frozen-lockfile
pnpm local-stack:upgrade
```

This rebuilds the shared image, stops the existing containers, then force-recreates them
and reruns migrations while preserving the four volumes. Stopping first matters: Compose
startup dependencies do not stop an old worker while a new migration runs. Allow downtime
for this procedure; it does not support a rolling upgrade with mixed application versions.

Every PostgreSQL consumer launched by the packaged runtime checks the complete migration
ledger against its release's SQL names and content digests before starting. A missing,
changed or extra migration refuses startup. Migrations also refuse a database with unknown
migration names. Run the required forward migration and data conversion before admitting
traffic. For the 26-to-27 transition, follow the [pairing-key upgrade](pairing-code-keys.md#upgrade-existing-requests-without-losing-approval), including its separate key and conversion step.
For the 27-to-28 transition, follow the [recovery-code upgrade](recovery-code-keys.md#upgrade-existing-requests-without-losing-their-history). Stop old account writers, add the independent recovery key map and convert existing rows before restarting.

The original lifecycle receipt proves same-schema recreation. The separate
[schema upgrade rehearsal](#rehearse-a-schema-changing-upgrade) covers one pinned forward
upgrade and recovery of the old release from its own backup. Neither supports running old
code against an upgraded database as a downgrade.

Reset only when you intend to lose all local Cloud state:

```sh
pnpm local-stack:reset
```

Reset removes this Compose project's containers, network and named volumes. The next start
creates a new local identity, an empty database and empty object storage.

## Enable integration profiles deliberately

The default stack excludes two workers whose prerequisites cannot be generated safely.

The backup worker launches a disposable verifier for each snapshot. Build the verifier
from a compatible committed Waitron revision, with a package-read token supplied through
`NODE_AUTH_TOKEN` (the build uses a Docker secret):

```sh
WAITRON_CHECKOUT=/absolute/path/to/waitron \
  CLOUD_VERIFIER_IMAGE=waitron-backup-verifier:local \
  node scripts/build-backup-verifier.mjs
CLOUD_VERIFIER_IMAGE=waitron-backup-verifier:local \
  docker compose --env-file deploy/local-stack/local.env \
  --profile backups up -d backup-worker
```

Rebuild the Cloud stack image after updating its worker code. The trusted worker has the
Docker CLI and Docker socket; this grants it control of your local Docker daemon. The
untrusted verifier receives neither the socket nor any host mount. It has no network,
a read-only image, 1024 MiB total memory with swap disabled, and a 256 MiB scratch tmpfs.
You can set `CLOUD_VERIFIER_MEMORY_MIB` (128–2048) and `CLOUD_VERIFIER_SCRATCH_MIB` (1–512).
Scratch consumes the same memory budget; oversize restores fail instead of spilling to disk.
Use this optional profile only on your disposable local deployment host. See
[the verifier boundary and its proof](backup-verifier-containment.md) before interpreting
these limits as evidence about another host or image.

The remote-configuration reconciler needs a trusted directory containing `config.json`,
route signing keys, certificate requests, an ACME account key and a DNS provider module.
Paths inside `config.json` must use the container's `/run/reconciler` mount:

```sh
LOCAL_STACK_RECONCILER_DIR=/absolute/path/to/reconciler-inputs \
  docker compose --env-file deploy/local-stack/local.env \
  --profile remote-reconciliation up -d remote-reconciler
```

The local stack publishes an empty gateway manifest for its lifecycle checks. For a
routed gateway and custom-name certificate issuance, use the separate
[local remote access rehearsal](local-remote-access.md#run-the-proof). These profiles
fail when their external inputs are missing. The default lifecycle proof checks
the deployment with local fixtures and makes no claim about a live DNS provider
or certificate authority.

## Rehearse the complete lifecycle

Run the proof from a clean Cloud checkout. It chooses a random Compose project and random
loopback ports, then removes that exact project's containers, network and volumes even after
a failure:

```sh
export NODE_AUTH_TOKEN="$(gh auth token)"
pnpm proof:local-stack /tmp/waitron-cloud-local-stack-receipt.json
pnpm verify:local-stack /tmp/waitron-cloud-local-stack-receipt.json
```

The receipt records the source revision, bindings, image IDs, migration count, redacted
configuration fingerprints, database and storage markers, phase timings and cleanup counts,
including removal of the proof image tag.
It contains no credentials. A clean run on 2026-09-27 applied 25 migrations and measured
14,818 ms for installation, 8,661 ms for restart and 19,114 ms for rebuild and recreation.
Those local timings describe that run only. They are not availability or capacity targets.

## Understand the production boundary

Read the [C41 release and upgrade proposal](superpowers/specs/2026-10-22-cloud-release-upgrade-design.md)
for recommended release identity, shared maintenance versus hosted-venue cohorts,
pause/resume and compatibility rules. It is unapproved and unbuilt; the local
commands and receipts on this page do not implement that production process.

The stack does not provide provider infrastructure, public ingress, production certificates,
DNS, secret management, database backup or failover, external monitoring, alert routing,
worker sizing, high availability or rollback across incompatible schemas. Use it to validate
packaging and lifecycle behavior before you choose those production controls. The remaining
deployment work stays in the [Cloud backlog](backlog.md).

For a database created before keyed pairing-code storage, follow the
[pairing-key upgrade](pairing-code-keys.md#upgrade-existing-requests-without-losing-approval)
before restarting account workers. New local stacks create the independent key in
the private runtime configuration; existing volumes keep their current identity.

## Rehearse a schema-changing upgrade

Run the version-pair proof from a clean checkout with Docker running and access to the
private packages in the pnpm store or through your configured package token:

```sh
pnpm proof:schema-upgrade /tmp/cloud-schema-upgrade-receipt.json
pnpm verify:schema-upgrade /tmp/cloud-schema-upgrade-receipt.json
```

You get a version-1 receipt naming the proof driver's revision and both application
revisions: `9a56d0122bf6872a0200735a7b1e3a23ad4f825c` has 26 migrations;
`eafd97ad5ac51563e91c821d4c957ef996e5d3fb` has 27. Their SQL and application commands
come from independent history checkouts with locked dependencies. The receipt also names
the ledger digests, timings, individual checks and resource cleanup counts.

The proof starts two organisations and installations on the old version, retains a
pending encrypted email and pairing request, and takes a logical PostgreSQL backup.
With old consumers stopped, it interrupts the real pairing-schema migration at a database
lock, checks rollback, retries migration and converts the old pairing verifier with its
separate key. New account traffic then proves identity, completed-operation retries and
tenant isolation; the email worker delivers the retained message exactly once.

The current deployment gate refuses new consumers on the old or interrupted schema and
old consumers on the new schema. Historical binaries did not contain that gate. The proof
runs them through `deploy/local-stack/schema-consumer.mjs` from the current checkout;
it does not claim that invoking their old CLI directly has the same protection.
The packaged current runtime applies the same check to account, email, monitor, usage,
probe, backup and reconciliation roles. Storage, gateway and gateway-manifest roles do not use PostgreSQL.

The second half restores the old backup into a separate PostgreSQL container and starts
the old application with matching external keys. A wrong email key cannot decrypt its
pending message. The restored installation retries and tenant checks pass while the
original upgraded database stays unchanged. See [the recovery boundary](database-recovery.md#recover-an-old-release-after-a-schema-upgrade).

On 2026-09-29 one local run measured 1,768 ms for the interrupted-and-retried upgrade and
1,757 ms for recovery. Those phases exclude checkout and dependency setup. The proof
uses real host Node processes, PostgreSQL 18 and Mailpit; container packaging remains
covered by the separate lifecycle proof. It covers this version pair only, with stopped
consumers. Provider backups, online migration, production traffic routing, capacity and
recovery objectives still need deployment-specific evidence.

## Use the isolated LAN test deployment

Use the [test Cloud guide](test-cloud.md) for the separate HTTPS project, private CA, capture mailer and image-only deployment commands. The files and local proof are implemented; the test box is not deployed yet. Keep plan enforcement and translation off until their remaining integration gates pass. Your ordinary loopback stack keeps its existing origin and lifecycle commands.

The dormant PR7 runner and pre-release assembler do not qualify a published image.
The [release-driver handoff](test-cloud.md#release-driver-handoff) assigns the
supported-release upgrade, matching four-volume rollback, both original client
exchanges and final release receipt to the later owner-authorised Cloud/Waitron
release driver. Keep snapshots unavailable and enforcement off until those gates
and the separate reviewed deployment are complete.

## Exercise live guest-menu controls

Use a disposable PostgreSQL instance to check that the live menu block survives
an upgrade and that the private eligibility check respects it. Run the portal
check to see the owner-facing controls in both languages and themes.

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test test/schema-compatibility.test.ts
node scripts/test-postgres.mjs exec node --test --test-concurrency=1 packages/remote-access/test/guest-menu.test.ts packages/account-http/test/guest-menu.test.ts
pnpm --dir apps/portal build
node scripts/test-postgres.mjs exec node --test apps/portal/test/guest-menu-browser.test.ts
```

Migration 098 removes old hosted pages and preserves venue blocks. If your local
stack used the optional guest Compose override, remove it from `COMPOSE_FILE`
before upgrading. Use the [paired-box rehearsal](test-cloud-service-controls.md)
to exercise the live menu through the test gateway.

## Try the worldwide admin console

Use a separate, empty PostgreSQL database for the worldwide console. Its startup
creates only admin accounts, sessions, rate limits and passkey records; it refuses
a database containing customer migrations or organisations. Never point it at a
country database. The implementation is in `packages/account-http/src/worldwide/`.

Build the existing portal assets with `pnpm portal:build`. Set `DATABASE_URL` to
your local console database and `CONSOLE_RATE_KEY` to a fresh 32-byte hexadecimal
value, kept outside the repository. Then run:

```sh
CLOUD_PORTAL_ASSETS_DIR=apps/portal/dist \
CONSOLE_ORIGIN=http://localhost:3000 \
CONSOLE_COUNTRIES='{"ES":"https://country.example.test"}' \
node packages/account-http/src/worldwide/server-cli.ts
```

For a fully local rehearsal, inject the synthetic country fetcher as the named
browser test does; the example address above intentionally reports unavailable.
Readiness means the country API has its expected database schema, not that its
venue services or outside availability check have passed.

In another terminal with the same `DATABASE_URL`, provision your first admin:

```sh
node packages/account-http/src/worldwide/admin-cli.ts create "Console administrator"
```

The command prints a one-use secret. Paste it into the enrolment field at
`http://localhost:3000` within ten minutes, then create a passkey. Keep the secret
out of URLs and logs. `reissue "Console administrator"` revokes that admin’s old
passkeys and sessions before issuing a fresh secret for an active admin. `disable` permanently revokes that admin;
create a new named admin if they need access again.
The worldwide console handles admin access, country readiness and release requests.
Country operators still approve and track the rollout on their country site.

### Try the deployment request locally

Use the browser test to sign in, choose Spain and submit a synthetic release commit
with Enter. The test supplies a fake dispatcher and checks that the console announces
**Request sent** with a link to the run. The HTTP test sends the GitHub client's
requests to a loopback server and checks its handling of a missing run ID, refusal,
redirect and timeout.

```sh
pnpm portal:build
node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test test/worldwide-http.test.ts
node scripts/test-postgres.mjs exec pnpm --dir apps/portal exec node --test test/worldwide-browser.test.ts
node --test scripts/country-release.test.mjs
```

Leave `CONSOLE_GITHUB_CLIENT_ID`, `CONSOLE_GITHUB_INSTALLATION_ID` and
`CONSOLE_GITHUB_PRIVATE_KEY` unset for normal local use. The API requires all three
when any is set. The Kubernetes deployment reads them from the optional
`worldwide-console-github` Secret and gives them only to the API container.

Live setup needs separate owner approval. It requires the GitHub App's repository
Actions write permission, the workflow's `COUNTRY_RELEASE_APP_ACTOR_ID`,
`COUNTRY_RELEASE_APP_LOGIN` and `COUNTRY_RELEASE_REVIEWED_BRANCH` settings, and
branch protection for `main`, the reviewed release branch and the request branches.
Use the App bot's numeric account ID and login for the first two settings.
Actions write also lets the App start other workflows and cancel, rerun or delete
runs in this repository. [GitHub run permissions](https://docs.github.com/en/rest/actions/workflow-runs)

**Request sent** means GitHub accepted the dispatch. Open the run to see whether
it published the request on `deploy-requests/<country>`. If the console cannot
confirm the request, check GitHub before submitting again. A repeated submission
can create another run, which reads back an already published request for that commit.

`deploy/kubernetes/worldwide.yaml` supplies a single console pod with a TLS proxy.
It expects a `worldwide-console` Secret containing `database-url` and `rate-key`,
a `worldwide-tls` Secret containing the combined certificate/key as `tls.pem` (covering both `waitron.io` and
`console.waitron.io`), and
a `worldwide-proxy` ConfigMap containing `deploy/worldwide/proxy.cfg` as `proxy.cfg`.
These are operator-supplied inputs, not committed credentials. Run the admin CLI
inside the `api` container when provisioning a cluster admin. The unused `api`
AWS role grants no application-secret access. The service uses P2’s node ports
30443 for HTTPS and 30999 for TCP health; P1 still owns node target registration.

The proxy serves HTTPS only. Apex `/` redirects to exactly `https://es.waitron.io/`
and discards queries; other apex paths return 404. Console requests stay on
`console.waitron.io`. Its loopback proxy replaces the caller-address header; the
app trusts only that proxy for separate per-caller rate limits. The local-stack Dockerfile can build the qualification
image, but its development mode and bundled tools are not a qualified production
image. No public DNS, certificate, resource creation or deployment is authorised
by this example. The real-proxy test is
`packages/account-http/test/worldwide-hosting.test.ts`.
