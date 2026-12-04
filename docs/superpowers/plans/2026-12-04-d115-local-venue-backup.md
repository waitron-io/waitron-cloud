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
   different decryptor. The synthetic grant supplies the venue and installation IDs and key
   reference. Require captured source ID to equal the running demo's. Use the capture's digest,
   byte count, time and module map. Keep plaintext in the private copy and delete it after capture.
2. Run the disposable cell's storage worker in `existing` mode (`CLOUD_TEST_SERVICE_PLANS=0`)
   so its reconciler does not revoke the two synthetic credentials. Use the cell image's
   `testStorageOptions`, `openStorageAuthority` with `policyMode: "existing"` and `BackupObjects`.
   Send a small driver through `kubectl exec` to the `cloud` pod's `storage` container, where
   the CA, endpoint and reload socket are available. Create one disposable bucket and assign
   its two `streams/<venue-id>/` prefixes to scoped writers and readers. A's writer uploads
   the encrypted backup. Discard the original file, then send only A's GET body to the verifier.
   Check nonzero length and SHA-256 against capture. A's reader and writer must get HTTP 403
   `AccessDenied` on B's known object and an unused B key respectively. B's own credentials
   must succeed on those same requests. Treat missing controls, TLS errors and timeouts as failure.
3. Build the verifier from that exact Waitron commit using Cloud's existing verifier Dockerfile
   and image build steps in a disposable copy. Generate the descriptor with the built bundle's
   `currentBackupVerificationTarget`, and assert the resulting image matches it. Keep the
   tracked verifier pins and deployment unchanged. Load the image into kind and check the
   running pod's configuration digest against the recorded build. Create a fresh `runsc` pod
   as UID 1000 with a read-only root, no service or token, and a 256 MiB disk-backed `emptyDir`
   at `/scratch`. Use a Calico default-deny policy and confirm a live cell endpoint answers
   the control client and fails from the verifier pod. Use non-TTY `kubectl exec -i` to run
   `node /verifier/container-entry.mjs --bound`. Use the complete `backup-data-restore/v1`
   request and `verificationInput` in `packages/backups/src/verification-transport.ts`.
   Bind the synthetic grant IDs and key reference, source node, manifest v1 metadata, built
   target, image digest and fresh attempt IDs and deadline. Accept only the validated `passed`
   result with `activation: not_attempted` and matching length and digest. In a second fresh
   pod a same-length corruption of the downloaded bytes must return `invalid/archive_digest_mismatch`.
   Delete the disposable cluster, bucket state, credentials and private scratch on exit.

Keep the proof in `scripts/rehearse-hosted-venue-backup.mjs` (120–200 lines) and its instructions
and limit in `docs/local-deployment.md` and `docs/backlog.md` (40–70 lines). Expect zero product or
separate test lines. Run the proof against real Waitron, real SeaweedFS and real kind on the Linux
test box. Keep keys off arguments and logs. Record the first named failure or the complete pass.
Automatic backup scheduling, catalogue changes, activation and production remain outside this slice.
