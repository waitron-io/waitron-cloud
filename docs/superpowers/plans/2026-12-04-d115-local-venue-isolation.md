# D115 local hosted venue isolation

**PLAN FOR APPROVAL**

Run two synthetic venues on one worker. From the cell client, reach both and measure how quickly one
answers while the other hits its CPU limit. Check that each venue can read only its own disk and that
its outgoing connections to the named targets are blocked. The Lane G watcher set the scope on
4 December 2026 at 11:41 CET in `~/waitron-campaign-g/questions.md`. Build after Claude’s review and
watcher clearance. Use disposable local kind and synthetic data. Production sizing, fiscal changes and
provider work are outside this slice.

## Build

1. Assert both limits in `deploy/kubernetes/render.test.mjs`, preserving every existing check. Run `node
   --test --test-name-pattern='local hosted venue|hosted venue placement'
   deploy/kubernetes/render.test.mjs`. See the new check fail for missing limits. Add only `500m` CPU and
   `768Mi` memory limits in `deploy/kubernetes/hosted-venue-local.yaml`, then require all ten cases to
   pass.
2. Extend `docs/local-deployment.md` alongside the restart and placement guides. Reuse #1588’s images,
   demo and cell client on the locked Linux test box. Use a dedicated kubeconfig, kind 0.31.0 and the
   Kubernetes 1.34.3 image digest, with one control plane and one worker. Use #1589’s placement input for
   `local` (A) and `annex` (B). Match both selectors, live pods and bound volumes to that worker. Confirm
   separate gVisor sandboxes and run the cell client there too. [kind image
   pins](https://github.com/kubernetes-sigs/kind/releases/tag/v0.31.0)
3. Replace default kind networking for this run with Calico v3.32.4 in iptables mode, matching the kind
   pod subnet. Keep the rendered ingress and egress rules. Kubernetes NetworkPolicy exempts the resident
   node. Set `FELIX_DEFAULTENDPOINTTOHOSTACTION=DROP` in the pinned manifest to block pod-to-local-node
   connections. Require kubelet readiness for both venues and the cell workloads.
   [Kubernetes](https://kubernetes.io/docs/concepts/services-networking/network-policies/) ·
   [Calico](https://docs.tigera.io/calico/latest/network-policy/hosts/protect-hosts) ·
   [Manifest](https://raw.githubusercontent.com/projectcalico/calico/v3.32.4/manifests/calico.yaml)

## Pass rule for the first run

- **Targets.** From both Waitron containers, check TCP to the peer pod on 8443, a temporary ClusterIP
  Service for that peer, Mailpit in the cell on 8025, CoreDNS in `kube-system` on 53, a listener on every
  kind node IP, the API Service and direct endpoint, and a metadata mock on `169.254.169.254:80`. Match
  each headless Service’s DNS result to its pod IP from the cell client. Bind the mock on the
  control-plane node. Verify the worker’s `/32` route via that node and a fallback block against off-cell
  routing before any dial.
- **Connections.** Prove each listener accepts connections before and after the venue attempts. Use a
  node-side client for the worker’s listener and require the cell client to time out there. Use the cell
  client for every other control, including the mock’s fixed reply and certificate-verified `/health` HTTP
  200 from both venues. Each venue attempt must report a 3-second connect timeout within an 8-second
  command deadline. Connection fails the check. Refusal, missing control or command failure invalidates
  it.
- **Disks.** Require distinct claim IDs, bound volumes and backing directories. Write distinct markers.
  Each workload reads its own marker and finds no peer marker. Trace live mounts to the backing
  directories and require the peer disk and service-account token to be absent from the mounts. The
  separate restart rehearsal already covers replacement.
- **Load.** Verify effective CPU and memory limits in the worker’s resource groups for both containers.
  Run a 35-second CPU loop inside A’s Waitron container. From the cell client, time 20
  certificate-verified B `/health` requests at one per second before load and 20 starting five seconds
  into load. Require 40 HTTP 200s within one second each, without retries. The p95 (19th-fastest of 20)
  must stay at or below 250 ms and rise by at most 100 ms. During loaded samples, A must average at least
  0.4 cores and show increased CPU throttling in its resource group. Keep pod IDs and restart counts
  stable during sampling and require both venues Ready afterward.

Record pins, commands and results, including raw timings, in the PR. Clean up owned fixtures and the
cluster. Record the local result in `docs/backlog.md`. D115 and production qualification stay open.
Estimate 2–4 manifest, 4–8 test and 120–180 guide and backlog lines. Next, back up
to a venue’s own bucket prefix and restore into a fresh local pod, unless review identifies a handover
dependency.
