# Parallel storage-cache fixture failure on main

One of two fixtures in `deploy/test-cloud/storage-cache.test.mjs` failed
without error detail. Readiness, handoff and S3 gRPC port fixes address separate
reproductions. On recurrence, retain the rejection detail. Keep the read-only
archive, two-success checks, single restart and deadlines.
[Original main job](https://github.com/waitron-io/waitron-cloud/actions/runs/39943355021)

The loopback check failed locally when a named listener held its chosen
HTTP port. With that port in SeaweedFS's saved options, the check passed
while the listener stayed up. The processes that held CI ports 16352 and
15465 remain unknown. Reproduce HTTP admin fallback exhaustion or a collision
after the availability check before changing reservations or retries. Use
`node --test deploy/test-cloud/storage-admin-ports.test.mjs`. Real token
issuance and expiry, concurrent valid-cache publication, general readiness and
filesystem refusal cleanup retain their own qualification.

## Storage archive download failure reporting (D441)

The original HTTP/2 interruption and a later pinned-archive fetch failure are
unexplained. On recurrence, read the request and its headers, status or body
phase. Keep one attempt with a 30-second limit for native startup.
[Shared download diagnostics](https://github.com/waitron-io/waitron-cloud/pull/984)

On 29 December 2026 [native startup in the Amazon proxy test](https://github.com/waitron-io/waitron-cloud/actions/runs/52552734380/job/162599555983)
failed before any headers arrived, on its only attempt (`NGHTTP2_REFUSED_STREAM`).
With no retry, longer pauses between attempts (D585) could not have helped.

## Cooperative native storage port ownership

The fixture reserves eight ports before binding and holds them through child
exit. Compare kernel port ranges and competing outgoing traffic on Linux.
Historical socket owners, the 55-second slowdown, a default admin bind refusal
outside the claims and admin-worker functionality remain unqualified. A driver
killed before native startup can leave claims. Compose and Test Cloud use a
different SeaweedFS release and publish no host admin port.
[Port ownership and remaining boundaries](https://github.com/waitron-io/waitron-cloud/pull/1118)

## Current browser and identity-port qualification (D499)

The identity fixture binds on port zero. Earlier bind failures, the peer in
the D548 merge and the original browser reconnect still lack attribution.
Capture post-start identity errors separately. Keep the owner-approved zero
TCP probes on the three TLS refusals. Run
`pnpm test:cloud-cost:conformance --only remote-browser-conformance.test.mjs`
for the browser journeys.
[Historical identity bind](https://github.com/waitron-io/waitron-cloud/actions/runs/40990548896)

## Extraction-refusal seed acquisition (D530-4)

The seed download aborted on one run and exhausted three header attempts on
another. The provider cause remains open. On recurrence, read the stage from
the shared seed fetch. Keep three attempts, 30 seconds total, ten seconds of
inactivity, exact digests and private cleanup.
[Later seed failure](https://github.com/waitron-io/waitron-cloud/actions/runs/43997929253/job/133754693086)

## Every SeaweedFS archive fetch and a controlled-copy proposal (D530-4)

The shared helper serves native startup, test seeds, conformance and local-stack
image preparation. Keep the caller's attempt and deadline policy, digest checks
and private cleanup. Conformance keeps three attempts, 120 seconds total and
30 seconds of inactivity. Arbitrary hook pre-emption remains open.
[Acquisition inventory and limits](https://github.com/waitron-io/waitron-cloud/pull/1025)

On 9 December 2026, `docker compose build --builder <fresh-builder> --no-cache account`
completed on Linux x86-64 at `89282f8fd727`. The fresh fetch passed the digest
check, and the image reported SeaweedFS 4.47 and contained the portal's
`dist/index.html` and `dist/app.js`.

### Controlled-copy proposal, deferred by the owner

Count new archive failures after consolidation and incident recovery. D585
checks whether pauses longer than the current one and two seconds help in
healthy CI. The owner deferred a Cloud-owned R2 archive copy behind a custom
domain. Revisit only with measured failures, current pricing, allowance,
publication authority and a defined consumer change. Preserve upstream notices
and digests. GHCR remains an alternative on the same provider as the current
release assets. [Costed proposal and alternatives](https://github.com/waitron-io/waitron-cloud/pull/966)

## Storage test socket attribution and live progress (D575)

In [the 21 December nightly](https://github.com/waitron-io/waitron-cloud/actions/runs/50782211927/job/156711374717),
the exhausted-port check passed (test 1258). The nested bucket refusal was deliberate
and its cleanup check passed (test 1265).

On recurrence read the reservation phase, port and holder, and the last
`storage_admin_progress` stage. The loopback check's chosen HTTP port now
allows fallback on startup. The default-listener refusal, port 43549
refusal, held-bucket timeouts and admin control timeouts remain open. The record survived SIGTERM and was
lost on SIGKILL. GitHub job-timeout and PostgreSQL-wrapper signals and a closed
stderr remain unqualified. Keep the allocation and retry rules, 101 listeners,
one restart where enabled, ownership and cleanup checks, and 90-second control
and 120-second wrapper limits.
[Port 43549 job](https://github.com/waitron-io/waitron-cloud/actions/runs/41897316384/job/126812884123) · [Admin control job](https://github.com/waitron-io/waitron-cloud/actions/runs/41996943278/job/127142507219)

## Admin owner probe draining (D581)

Both admin fixtures now drain probe bytes. This fixes a reproduced listener
that could not close after its peer disconnected. The original CI log lacks
accepted-socket evidence. A peer that stays connected can still delay shutdown.
[Earlier listener timeout](https://github.com/waitron-io/waitron-cloud/actions/runs/41986274075/job/127107818923) · [Handoff and diagnosis](https://github.com/waitron-io/waitron-cloud/pull/1396)
