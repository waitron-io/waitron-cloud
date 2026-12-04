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
3. Use the existing kind networking and rendered policy for the first run. Require the system and cell
   workloads to become ready. If a target is reachable from a venue, record the connection and the
   protection that failed. Take the smallest proposed fix back to the watcher before changing the
   networking setup. Keep policies, listeners and deadlines the same for the first pass or named failure.

The first completed run on kind networking reached the shared worker from both venue pods. At
12:20 CET the watcher cleared a repeat of the same checks on a fresh kind cluster with pinned
Calico and its workload-to-host drop. This clearance covers the disposable cluster.

## Pass rule for the first run

- **Targets.** From both Waitron containers, check TCP to the peer pod on 8443, a temporary ClusterIP
  Service for that peer, storage on its cell pod IP and published node ports 8333 and 8444, CoreDNS in
  `kube-system` on 53, a listener on each kind node IP, the API Service and direct endpoint, and the
  existing rehearsal listener on the disposable kind Docker network. Match each headless Service’s
  DNS result to its pod IP from the cell client. Bind a mock at `169.254.169.254:80` on the control
  plane. Before dialing, verify the worker’s exact route via that node and a worker-local fallback
  blackhole for that address ahead of the default route, so the probe stays inside the owned network.
- **Connections.** Prove the targets accept connections from the cell client or, for node listeners, a
  node-side client before and after the venue attempts. Require the mock’s fixed reply and
  certificate-verified `/health` HTTP 200 from both venues in the cell client. From a pod with open
  egress in `default`, require the same peer HTTPS port to be blocked on both venues. Require a reported
  3-second connect timeout within an 8-second command deadline for every denial. A connection fails the
  check. Refusal, missing control or command failure invalidates it.
- **Disks.** Require distinct claim IDs, bound volumes and backing directories. Write a different marker
  from the worker into each backing directory. Each workload reads its own marker and finds no peer
  marker. Match live mounts to the backing paths and require the peer disk and token mount to be absent.
- **Load.** Check both effective CPU and memory limits and record peak memory in the worker’s pod
  resource groups. Use 35 seconds of CPU load in A’s Waitron container with as many busy threads as
  the worker reports CPUs. Inside the cell client, time 20 certificate-verified B `/health` requests
  at one per second before load and 20 starting five seconds into load. Require 40 HTTP 200s within
  one second each, without retries. The p95 (19th-fastest of 20) must stay at or below 250 ms and rise
  by at most 100 ms. A must average at least 0.4 cores and show increased CPU throttling during loaded
  samples. Keep pod IDs and restart counts stable during sampling and both venues Ready afterward.

Record pins, commands and results, including raw timings, in the PR. Clean up owned fixtures and the
cluster. Record the local result in `docs/backlog.md`. D115 and production qualification stay open.
The demo limits reserve the same CPU and memory with the scheduler. Record whether both fit on the
worker. Estimate 2–4 manifest, 4–8 test and 120–180 guide and backlog lines. A later local backup and
restore can use a synthetic copy without starting it as an active venue. Use the verification path
and per-venue storage credentials. Recheck isolation when backup egress changes.
