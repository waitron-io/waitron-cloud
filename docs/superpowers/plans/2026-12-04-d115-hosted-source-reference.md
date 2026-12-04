# D115 hosted source reference

Cloud and Waitron implementers can use one documented identity when they compare
an emergency declaration with Cloud’s current hosted allocation. On 4 December
2026 at 14:52 CET in Lane G’s `questions.md`, the watcher, speaking for Waitron,
wrote that the mapping was “cleared in principle”. The 15:00 clearance asks Lane G
to publish it while Lane J is paused. Cloud main has Lane J’s draft (#1594) and the passing local
backup and restore rehearsal (#1593, `414933515`).

## Record the Kubernetes mapping

In `docs/waitron-integration-contract.md`, use the existing D634 declaration
and A1018 question 2. Define `provider.resourceUid` as the `metadata.uid` of
the venue’s StatefulSet, the Kubernetes object that keeps the venue server
running. A normal Pod replacement keeps that StatefulSet identity. Match the
UID, `installationId` and `allocationGeneration` together against Cloud’s
future inventory in the named cell. Keep `restartPrevented` and the actor in
the signed declaration as the person’s confirmation.

Leave open how the box gets a trusted current reference, how the allocation
number advances when a controller changes, and how the person can confirm the
venue will stay stopped if Cloud can scale the controller back up or recreate it.
The D634 build questions still cover who can stop the resource and who can
declare the emergency. Keep the existing separate executor, local v1 with
`provider: null`, signed v2 and its generic example, retry and release gates,
and the 18 November box-to-Cloud confirmation. The choice applies to
Kubernetes. A full shared format pin and handover implementation are later work.

Update the existing P6 entry in `docs/backlog.md` with the recorded mapping.
Expect about 10–15 changed Markdown lines, zero implementation and test lines.
Run `git diff --check` and check both Markdown files for UTF-8, no NUL and a
final newline. Compare the signed example and the 18 November section with
main byte for byte. Lane J reads the published revision when it resumes.
