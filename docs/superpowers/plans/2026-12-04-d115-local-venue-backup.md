# D115 local hosted venue backup and recovery

The watcher asked on 4 December 2026 at 11:41 CET in Lane G's `questions.md`, “After it:
backups and recovery for a hosted venue on the local cell (its own bucket prefix, restore
into a fresh pod), unless the plan review finds that needs the handover contract first.”
Use the [local isolation cell](../../local-deployment.md#rehearse-isolation-between-hosted-venues)
from #1591. An operator can verify that the hosted demo's stored backup restores to a fresh
pod's private disk. Starting a replacement as a trading server still needs handover.

## Pass rule before the first run

1. Provision the rendered demo at Waitron `cd3ae745c950964e2c6cf6fb8c4ef36ea619da59`.
   Read its synthetic legal name and node ID, stop it cleanly and take a private copy of its
   claim. Use `runCloudArchive` in Waitron's `apps/server/src/testing/cloud-archive.ts` against
   that copy. Follow the key and sealed-state setup in `backup-verification.demo.test.ts`
   only in the copy, preserving its original venue and node. The same test couples real Cloud
   capture with verification at this revision. The local-folder v2 backup goes through a
   different decryptor. Use the synthetic grant for venue and installation IDs and derive the key
   reference from its venue ID and key version. Require captured source ID to equal the demo's.
   Use the capture's digest,
   byte count, time and module map. Keep plaintext in the private copy and delete it after capture.
2. Run the disposable cell's account and storage workers in `existing` mode
   (`CLOUD_TEST_SERVICE_PLANS=0`) so neither revokes the synthetic writers. Use the cell image's
   `testStorageOptions`, `openStorageAuthority` with `policyMode: "existing"` and `BackupObjects`.
   Send a small driver through `kubectl exec` to the `cloud` pod's `storage` container, where
   the CA, endpoint and reload socket are available. Create one disposable bucket and assign
   its two `streams/<venue-id>/` prefixes to scoped writers and readers. A's writer uploads
   the encrypted backup. Discard the original file, then send only A's GET body to the verifier.
   Check nonzero length and SHA-256 against capture. A's reader and writer must get HTTP 403
   `AccessDenied` on B's known object and an unused B key respectively. B's own credentials
   must succeed on those same requests. Treat missing controls, TLS errors and timeouts as failure.
3. With the GitHub Packages token passed privately, build Waitron at that commit first. Generate
   its descriptor with `currentBackupVerificationTarget`, then use Cloud's existing verifier
   Dockerfile and image build steps in a disposable copy to assert the image matches it. Keep
   tracked pins unchanged. Load into kind and match the pod's image configuration digest.
   Start a fresh `runsc` pod with an idle command, UID 1000, read-only root, no service or token,
   `enableServiceLinks: false`, 1 CPU, 1024 MiB memory and a 256 MiB disk-backed `emptyDir` at
   `/scratch`. Use Calico default-deny and a live cell endpoint with a successful control.
   With non-TTY `kubectl exec -i`, run `node /verifier/container-entry.mjs --bound`. Use
   `verificationInput` with the complete `backup-data-restore/v1` request and equal `captureId`
   and `pointId`. Bind grant IDs and key, source node, manifest v1, target, `name@sha256:<digest>`
   and fresh attempt IDs. Use a five-minute deadline and `CLOUD_VERIFIER_WORK_CUTOFF` set to
   that deadline in epoch milliseconds minus 30,000. Accept only the validated `passed`
   result with `activation: not_attempted` and matching length and digest. In a second fresh
   pod a same-length corruption of the downloaded bytes must return `invalid/archive_digest_mismatch`.
   Remove the verifier pods and copy when the driver exits. Delete the disposable cluster
   after the run to remove its bucket state, credentials and venue disk.

Keep the proof in `scripts/rehearse-hosted-venue-backup.mjs` (120–200 lines) and its instructions
and cold-copy and test-key limits in `docs/local-deployment.md` and `docs/backlog.md` (40–70 lines). Expect zero product or
separate test lines. Run the proof against real Waitron, real SeaweedFS and real kind on the Linux
test box. Keep keys off arguments and logs. Record the first named failure or the complete pass.
Automatic backup scheduling, catalogue changes, activation and production remain outside this slice.
