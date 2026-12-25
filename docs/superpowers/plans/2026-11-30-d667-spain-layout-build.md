# Build the Spain layout for one rehearsal (D667)

Give the operator a reproducible deployment for one synthetic on-site venue on `es-01`, with three private workers, managed PostgreSQL and S3, and cold copies in Paris. Build locally with synthetic inputs and mocked AWS plans. Keep the shared infrastructure deletion protections. [P1 country-cell contract](2026-10-22-cloud-country-cell.md#file-map-and-contracts)

On 30 November 2026 the owner answered “Accept both (Recommended)”, as relayed by the watcher at 13:37 CET in Lane G’s `questions.md`. That accepted the build estimate and the [costed practice run](2026-11-30-d667-real-spain-layout-cost.md). The watcher cleared the revised build at 15:07 CET. Book the paid window separately before accessing AWS.

Use the managed database admin login by reference. Use existing storage setup and package code. Backup and verifier workloads are outside this run. Record that limit in the release PR and the run report. [D115 owns hosted recovery](2026-11-30-d115-first-hosted-venue.md).

## Build checkpoints

Each slice gives the next operator a usable result and opens its PR within three hands-on hours. Stop at 24 hours, 730 added product lines or 485 added test lines across the build. The run script counts toward the product limit. Paths below are relative to `deploy/kubernetes/` or `deploy/aws/` as indicated.

| Slice | Usable output and check |
| --- | --- |
| Release input | Kubernetes `render.mjs` takes the selected `es-01` output of AWS `handoff.mjs` in `renderDeployment(infrastructure, release)`. `render.test.mjs` checks stable files and tree digest and rejects the wrong scope, wrong cell and mutable or missing images. Plan for 2.5 hours and 70 product / 45 test lines. |
| Workloads | Kubernetes `country.yaml` runs the existing account, worker and gateway commands with immutable images, existing probes, one schema gate and placement across zones. `render.test.mjs` checks the generated images and placement. |
| Identity | Bind the [P1 service accounts](../../../deploy/aws/contracts/p1-roles-v1.json) in `waitron-cloud-es`. The remote worker uses `remote-reconciler`. Renderer tests check the generated permissions. The booked run checks access to the named Secret and Lease in the cluster. |
| Services | Kubernetes `country-runtime.mjs` supplies existing commands with their credential references and endpoints. `country-runtime.test.mjs` checks verified RDS TLS settings, schema gating, secret references and isolated Mailpit configuration. |
| Targets | AWS cell outputs, ingress module and country edge attach both target groups to the three worker groups. Kubernetes `country.yaml` and `remote.yaml` wire TCP 30443, UDP 31820 and TCP 30999. `edge.tftest.hcl` checks attachments. Kubernetes `ingress.test.mjs` checks generated ports. |
| Node alarm | AWS `roots/country/evidence.tf` and Kubernetes `node-metrics.yaml` wire the pinned collector and existing alarm. `evidence.tftest.hcl` and `render.test.mjs` check permissions and the alarm dimension. |
| Private access | AWS cell module and country root let the operator forward to the private cluster through existing workers using Systems Manager and suspend and resume automatic node replacement. `cell.tftest.hcl` checks the operator permission and the exact API destination on 443. Keep EKS authentication and hostname verification. |
| Practice DNS | Agree one delegated child before this slice. The AWS DNS module and country edge and handoff use the child’s load-balancer aliases. `edge.tftest.hcl` checks the aliases, authority and existing default. |
| Trusted HTTPS | Agree one hand-issued certificate before the DNS slice. Mount it as a stored Secret in Kubernetes `country.yaml` and reuse routing from `deploy/test-cloud/proxy.amazon.cfg` in `country-proxy.cfg`. `ingress.test.mjs` checks hostname configuration and the Secret mount. |

Run the named product checks red first and register the Kubernetes tests in `test:local-stack`. Use the affected AWS checks with mocked providers. The paid run checks sign-in, traffic and certificate trust.

### Render the pinned release and workloads

From the repository root, use the saved OpenTofu output and a `release-v1.json` that maps [all eight roles](../../../deploy/aws/contracts/p1-roles-v1.json) to fully qualified registry addresses pinned by digest. The release contract includes the two backup roles even when the rehearsal deploys neither workload. Install the handoff tool's locked dependencies with `pnpm --dir deploy/aws install --ignore-workspace --frozen-lockfile`.

```sh
node deploy/aws/handoff.mjs tofu-output.json es es-01 > es-01-handoff.json &&
node --input-type=module -e '
  import { readFileSync } from "node:fs";
  import { renderDeployment } from "./deploy/kubernetes/render.mjs";
  const [infrastructure, release] = process.argv.slice(1).map(file => JSON.parse(readFileSync(file, "utf8")));
  console.log(JSON.stringify(renderDeployment(infrastructure, release), null, 2));
' es-01-handoff.json release-v1.json
```

The handoff command checks the input against the `infrastructure_v1` schema. The renderer returns `release.json` and five manifests with one digest covering all six files. `identity.yaml` creates `waitron-cloud-es` and binds the running pods to the selected cell's workload roles. The account process serves the portal using the `api` service account. `remote-state.yaml` supplies the initial route Secret and gateway Lease. `country.yaml` describes the workloads. Both probe replicas check the synthetic venue. The migration and database consumers use the selected RDS writer with hostname and CA verification. The consumers check the release migration ledger before starting.

For the booked rehearsal, apply `identity.yaml` first and place these inputs in `waitron-cloud-es`. Create the Secrets with the private operator session.

| Input | What to supply |
| --- | --- |
| ConfigMap `spain-rehearsal` | `portal-origin` is `https://d667-practice.waitron.io`. `cell-id` is the synthetic runtime UUID used to sign the initial gateway manifest. Set `factor-policy` to the JSON below. |
| Secret `spain-rds` | Set `login` to the URI-encoded username and password, joined with a colon, from the handoff's `database.admin_secret_ref`. Encode both values separately. Copy the login just before applying the manifests. If RDS rotates it, update the Secret and restart the database consumers before continuing. |
| ConfigMap `spain-rds-ca` | Put the Spain RDS CA bundle in `ca.pem` for the existing database commands. |
| Secret `spain-account` | Set `rate-key` to a 64-character hexadecimal key and `installation-issuer` to the rehearsal's Ed25519 private key in PKCS#8 DER format, encoded as unpadded base64url. Set `factor-keys` and `pairing-keys` to separate JSON objects mapping key IDs to independently generated 64-character hexadecimal keys. Set `factor-active-key-id` and `pairing-active-key-id` to an ID from their respective rings. Generate these keys separately from the rate key, email keys and installation issuer. |
| Secret `spain-email` | Set `keys` to a JSON object mapping outbox key IDs to 64-character hexadecimal keys. Set `active-key-id` to one of those IDs. |
| Secrets `spain-remote-worker` and `remote-gateway-identity` | Put `gateway-issuer.pem`, `gateway-signing-key.pem`, `gateway-wireguard.key` and the initial signed `gateway-manifest.json` in `spain-remote-worker`. Supply the matching files named by `remote.yaml` in `remote-gateway-identity`. The manifest, gateway and worker use the same runtime cell UUID. |
| Secret `spain-mailpit` | Supply `tls.crt`, `tls.key` and `ca.pem` for the private SMTP name `mailpit.waitron-cloud-es.svc.cluster.local`. Put the synthetic SMTP password in `password` and its matching `rehearsal:<password>` line in `auth`. Mailpit captures account mail. To read it, use `kubectl -n waitron-cloud-es port-forward deployment/mailpit 8025:8025`. |
| Secret `spain-practice-tls` | Put the hand-issued practice certificate chain and its private key together in `proxy.pem`. Mount it read-only in the gateway proxy. |

### Spain sign-in policy

On 2 December 2026, the owner chose “Documented values (Recommended)” for Spain’s
production launch. Set `factor-policy` to the JSON below for Spain’s production
launch and synthetic rehearsals. It gives you five minutes to finish a sign-in
challenge and 15 to enrol an authenticator, with up to ten tries for each. The 15 minutes replaced five
on 25 December 2026, when the owner chose “Fifteen minutes (Recommended)”. Follow the
[order for changing it](../../authenticator-app.md#configure-a-local-account-worker) on a running service.
The listed account limits allow 30 requests in 15 minutes, and the listed network address
limits allow 30 requests in one minute. Staff sharing an address share its limit.

```json
{"loginLifetimeMs":300000,"pendingLifetimeMs":900000,"challengeAttempts":10,"enrolmentAttempts":10,"loginAccount":{"limit":30,"windowSeconds":900},"completeIp":{"limit":30,"windowSeconds":60},"completeAccount":{"limit":30,"windowSeconds":900},"completeChallenge":{"limit":10,"windowSeconds":300},"manageIp":{"limit":30,"windowSeconds":60},"manageAccount":{"limit":30,"windowSeconds":900}}
```

### Finish the rehearsal inputs

The remote worker takes the box's WireGuard address from the selected cell's ingress handoff. The
handoff supplies the practice DNS alias and must include UDP port 51820. Use a fresh cell for
this rehearsal. Plan the address change separately before reusing a cell with a different address.

Create the initial records with `kubectl create -f remote-state.yaml`. On a retry, continue only if any errors are `AlreadyExists` and both records are present. Check with `kubectl -n waitron-cloud-es get secret/remote-routes lease/remote-gateway`. Apply `schema.yaml` and wait for its Job to complete before applying `country.yaml`. The release pins identify the Job, which runs the registration migration image and has one completion. Stop the rollout if the migration fails. Backup and verifier workloads stay outside this rehearsal. The rendered `country.yaml` includes the gateway Service on TCP 30443, UDP 31820
and TCP 30999. Both load-balancer target groups attach to all three worker groups.
The TCP health check reaches the ready gateway listener. The proxy uses the practice
certificate for the account hostname and passes staff TLS to the gateway. In the approved
window, use the [practice DNS input and delegation](../../aws-infrastructure.md#composed-ingress-and-dns).
Create `spain-practice-tls` before applying `country.yaml` because the gateway pod
needs it to start. If you replace the certificate, restart the gateway Deployment
to load it. This interrupts staff and venue tunnels, so do it before the first stop.
Verify public trust and staff access. Public requests share the account's per-address
limits, including ten sign-in attempts per minute.

Apply `node-metrics.yaml` once the cluster and its IAM roles are ready. The pinned
CloudWatch agent sends the failed-node count to the existing Spain performance log.
Before the first stop, check that CloudWatch shows a fresh
`ContainerInsights/cluster_failed_node_count` sample with `ClusterName=waitron-es-01`.
The mocked plans and renderer checks cover the wiring. During the booked run, check for samples after each stop and record any gap in delivery.

## Run once in the booked window

From the repository root in the booked window, use the practice AWS profile with permission to describe, stop and start the three rehearsal instances. Use the private API connection below. Lane G prepares a private JavaScript module outside the checkout before the booking with a default export of `{stops, probes}`. Provide three `{node, instance, survivor}` rows with the Kubernetes node name, its EC2 instance ID and the name of a different worker for the tunnel. Provide an async `probes(stop, kube, signal)` for the paired synthetic venue that returns `{api, browser, login, remote, signup, savedData}`. Use certificate verification and `createP1Budget` in the `api` request function. Set `browser.cookie` to the active session cookie and supply `login.email`, `login.password`, `login.mailbox` and `login.readMail`. The runner passes these to `createMeasuredSessionProbe` and `createObserverLogin` in `scripts/test-cloud-integration.mjs`. Supply an authenticated staff HTTPS check as `remote`. Bind `signup` using `createOutsideSignupProbe` with a fresh synthetic recipient per stop. Sign-up failures appear in `failures` for diagnosis. Bind `savedData` to read the same pre-seeded venue records and reject an empty result. The probe functions take an abort signal and reject a failed check.

```sh
node scripts/d667-spain-rehearsal.mjs /absolute/path/to/private-spain-probes.mjs > /absolute/path/to/private-evidence/spain-stops.jsonl
```

At each prompt, open the tunnel through the named survivor, suspend replacement for the worker you will stop and then press Enter. Each result row includes the worker’s Ready result when checked. If the observer or stop command fails, the row keeps any completed measurements and names the error before the run ends. Resume the worker's group before proceeding. If a stop aborts, restart the worker and remove any `node.kubernetes.io/out-of-service:NoExecute` taint after it has restarted. Then resume replacement. Keep the module and output with the private rehearsal evidence. The observer's `p1.backup` failures refer to saved-data reads in this run. Backup and verifier workloads are outside the rehearsal.

The runner counts the 90-second recovery window from each stop request. After recovery, at least 99% of checks must succeed for each of the session, staff access and sign-in probes. Saved venue data must still be present. For the gateway’s 2-second control and 10-second interruption, sample staff access in a separate observation between worker stops. Use the operator block and unblock commands. If a single command cannot perform one of those actions on this layout, record the gateway result as open.

Follow the [cost and teardown plan](2026-11-30-d667-real-spain-layout-cost.md#cost-and-limit), including the $25 stop with tax, hour-six teardown start and independent deletion check. Book any retry separately.

## Connect to the private Spain API

Use the AWS CLI, the Session Manager plugin and `kubectl` during the booked rehearsal. Ask the
rehearsal deployer for the instance ID of a surviving `es-01` worker and the Auto Scaling group
name for the worker you intend to stop. Ask the deployer to confirm that the surviving worker is
online in Systems Manager and uses
[SSM Agent 3.3.4851.0 or later](https://github.com/aws/amazon-ssm-agent/security/advisories/GHSA-w9jw-h72g-6hxc).
Then use the same named EKS operator role in both terminals. Set `worker` to the surviving
instance ID and keep this command running in the first terminal. Start it again if the session
times out.

```sh
aws ssm start-session --region eu-south-2 --target "$worker" \
  --document-name waitron-es-01-private-api
```

In the second terminal, save a rehearsal-only kubeconfig, the file that tells `kubectl` how to
connect and sign in. Redirect its network address to the local tunnel while keeping the original
EKS hostname and certificate authority for verification. The AWS CLI still provides the EKS token.

```sh
rehearsal_dir=$(mktemp -d)
export KUBECONFIG="$rehearsal_dir/config"
aws eks update-kubeconfig --region eu-south-2 --name waitron-es-01 &&
  cluster=$(kubectl config view --minify -o jsonpath='{.contexts[0].context.cluster}') &&
  endpoint=$(kubectl config view --minify -o jsonpath='{.clusters[0].cluster.server}') &&
  kubectl config set-cluster "$cluster" --server=https://127.0.0.1:8443 \
    --tls-server-name="${endpoint#https://}" &&
  kubectl get nodes
```

Set `group` to the Auto Scaling group for the worker you will stop. Pause health checks and
replacement for that group before the stop. This keeps Auto Scaling from replacing the deliberately
stopped instance during the observation. [AWS Auto Scaling process guidance](https://docs.aws.amazon.com/autoscaling/ec2/userguide/suspend-resume-considerations.html)

```sh
aws autoscaling suspend-processes --region eu-south-2 --auto-scaling-group-name "$group" \
  --scaling-processes HealthCheck ReplaceUnhealthy
```

Resume both processes after restarting the worker, or when aborting the stop. When aborting with
the worker still down, Auto Scaling can replace it after you resume.

```sh
aws autoscaling resume-processes --region eu-south-2 --auto-scaling-group-name "$group" \
  --scaling-processes HealthCheck ReplaceUnhealthy
```
