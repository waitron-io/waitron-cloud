# Verifier build qualification

## Bound verifier fixture build timeout (D312)

The first bound-verifier case failed after 125 seconds without retained build
progress. The cached and uncached fixture builds on the Linux test box passed
with a locally available Node base image. The hosted cause remains unknown,
and the other catalogue cases in that job were eight to twelve times slower
than successful comparisons.
[Bound-build diagnostics and cleanup](https://github.com/waitron-io/waitron-cloud/pull/539)

D636 also tracks two Worker image setup failures near 120 seconds, one
`ETIMEDOUT` and one exit 255. A successful retry left the cause open.
[PR #1239 job](https://github.com/waitron-io/waitron-cloud/actions/runs/43878424883/job/133337689541)

On recurrence, read the immediate build progress, original exit fields and
host and Docker service samples. Two Worker hooks report them. The third hook
and cancellation before reporting remain gaps. Keep the 120-second build
limit, the 150-second setup limit, the job limit and the verifier assertions.
For the bound case, run
`node --test --test-name-pattern='bound container returns exact child provenance only after confirmed cleanup' packages/backups/test/bound-container-verifier.test.ts`
on the Linux test box.
[D636 diagnostics and controls](../superpowers/plans/2026-11-16-d636-worker-build-diagnostics.md)

The PostgreSQL image-inspection stalls precede package tests. The account HTTP
and UI smoke cases had no service response in their logs. A separate client
probe also timed out in the 13 November portal nightly. On recurrence, compare
`docker_stall` service type, state and timestamps with the reporter clock and
direct socket outcome. A client timeout alone leaves the service's state
unknown. Keep the 120-second acquisition limit.
[Inspection failures and probes](https://github.com/waitron-io/waitron-cloud/pull/1203)

An [oversized-daemon inspection case](https://github.com/waitron-io/waitron-cloud/actions/runs/42161904817/job/127709403709)
in PR #994 read an incomplete state file at `ci-test-postgres.test.mjs:146`. That fixture has
since replaced the file whole (#1048); on a recurrence, look for another cause.

## Bound verifier test failure cleanup (D530)

**Open; the original Docker refusal is unexplained.** [The D462 backup job](https://github.com/waitron-io/waitron-cloud/actions/runs/41311315472/job/124862280459)
refused an invalid-archive verdict because child cleanup failed (20.197 seconds), and the
leftover child then failed later cases. The fixture now rescues only its own recorded children.
Use the controller's fixed diagnostics on the next occurrence (discovery, ownership,
removal, absence) before changing cleanup; do not repeat the passing concurrency probe without
a new failure or hypothesis. A lost create response before an ID, and a child created by a
separate host, stay outside the rescue. Keep every verifier assertion, authority check and
deadline.

## Container verifier memory-refusal observation (D335)

Keep the resource refusal, isolation, cleanup and later-snapshot checks. When
the entry process survives, it needs a distinct child killed by SIGKILL and a
fresh increase in `oom_kill`. A positive Docker OOM report also qualifies.
Docker's flag differed across Linux runs with the same child-kill evidence.
The cause remains open. Isolate the native Docker-flag control for
`bound-container-verifier.ts`, then use the Linux test box for real-container
reproduction. [Memory refusal evidence](https://github.com/waitron-io/waitron-cloud/pull/918)
