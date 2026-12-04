# D115 hosted source reference

Cloud and Waitron implementers can use one documented identity when they compare
a hosted source named in an emergency declaration with Cloud’s current allocation.
On 4 December 2026 at 14:52 CET in Lane G’s `questions.md`, the watcher, speaking
for Waitron, cleared that mapping in principle and asked Lane G to record it and
tell Lane J. Cloud main has Lane J’s draft (#1594) and the passing local backup and
restore run (#1593, `414933515`).

## Edit the existing contract

Edit only `docs/waitron-integration-contract.md`. In D634 (lines 1935–1960),
define `provider.resourceUid` for Kubernetes as the `metadata.uid` assigned to
the venue’s StatefulSet. The local manifest defines that controller and its Pod
template at `deploy/kubernetes/hosted-venue-local.yaml:41–51`. The reference
keeps the StatefulSet UID when a routine replacement changes the Pod UID.
Match the StatefulSet UID, `installationId` and `allocationGeneration` to the
current allocation in Cloud’s inventory.
Reject a previous allocation’s reference even if the StatefulSet UID still
matches. Keep `restartPrevented` and the actor inside the signed body as the
person’s confirmation. Keep the separately authorised executor role.

In question 2 of “A1018: answers to Lane A’s four questions” (lines 2870–2880),
replace the unqualified-resource-kind wording with a link to D634’s Kubernetes
choice and retain the remaining wire-format qualification. The assumption is that
this decision selects the Kubernetes representation only. Other provider wiring,
provider verification, trusted reference delivery, real deployment and a full
joint handover pin stay open. Preserve the existing build and activation gates,
local v1 with `provider: null`, copied-person sign-in
and `node.manage`, ordinary shutdown (lines 1998–2005), and the 18 November
box-to-Cloud copy confirmation (lines 2805–2835).

## Verify the published example

Keep `waitron.handover.declaration.v2` and its envelope. In the existing example
(lines 1962–1988), replace `host-117` with an illustrative StatefulSet UUID and
sign again with a disposable Ed25519 key. Publish the matching public key and
signature. In a separate Node run, parse the JSON envelope and read the printed
public key from the final Markdown. Use Waitron’s
`packages/contract/src/canonicalize.ts` at `b178cec033914426ffc119e71ea84de1ca6fdb7b`
on `{purpose, signerNodeId, body}` and verify the resulting UTF-8 bytes with
`node:crypto.verify`, the published public key and the published signature.
Expect `true`, then `false` after changing the resource UID in memory with the
signature fixed. Keep the existing identical-retry rule.

Run `git diff --check "$(git merge-base origin/main HEAD)" -- docs/waitron-integration-contract.md`
and check the final Markdown for UTF-8, no NUL and a final newline with Python.
The prose-only audit excludes this contract (`scripts/ci-input-audit.mjs:3–5`).
Expect about 12–18 Markdown lines touched, including three example lines,
zero code lines and zero test lines. Send Lane J the published revision and the
Kubernetes mapping once the checks pass.
