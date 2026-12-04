# D115 local hosted venue backup and recovery

This rehearsal builds on #1591 (`fd8eb7e9e`). The watcher wrote in
`~/waitron-campaign-g/questions.md` on 4 December 2026 at 11:41 CET, “After it: backups and recovery for a hosted venue on the local cell (its own bucket prefix, restore into a fresh pod), unless the plan review finds that needs the handover contract first.”
The 12:35 CET note puts this slice next. Prior Claude review found that isolated verification can
precede handover. Use synthetic data on the locked Linux test box and the existing disposable
[kind/Calico/gVisor rehearsal](../../local-deployment.md#rehearse-isolation-between-hosted-venues).

**Decision for plan review.** Waitron `cd3ae745c950964e2c6cf6fb8c4ef36ea619da59` writes numbered-key
v2 local archives (`apps/server/src/backup-sweep.ts:374`). The streamed verifier pin,
`71daa2410af1c50c3a23429596ae0fb0ef62f552`, accepts v1 passphrase frames
(`apps/server/src/artifact-cipher-file.ts:77`, `packages/provisioning/src/artifact-cipher.ts:7`).
Use the streamed revision for a fresh synthetic source by overriding the image in the disposable
render, subject to watcher clearance. If the newer source pin is required, the local-folder route
needs a compatible Waitron verifier. Both runtime Dockerfiles start `/app/node-entry.js` and package
`/app/backup-verification.js` as an importable module. Use the running server's capture routes and
Cloud's separate verifier image. Matching the revisions still leaves the real demo restore to prove.

## Pass rule to encode before the first run

Make `node scripts/rehearse-hosted-venue-backup.mjs` exit nonzero unless every check below passes.

1. Provision demo A with a unique legal name and record its source node ID. From the cell client
   over verified HTTPS with fresh management sign-in, `POST /api/backup/apply` with a private
   local folder, generated recovery key and Cloud backup off, then `POST /api/backup/run-now`.
   Require a newly completed encrypted archive. Pipe it out via non-TTY `kubectl exec` with venue
   egress still closed. Use Waitron's pinned archive readers to extract the manifest and check the
   stored copy's `db.dump` for the exact legal name, then discard the plaintext.
2. Use the cell's existing SeaweedFS and its `openStorageAuthority` adapter in
   `deploy/test-cloud/storage-authority.mjs` with `testStorageOptions` for the local configuration.
   Assign two synthetic venue IDs and scope their credentials to separate `streams/<venue-id>/`
   prefixes in one disposable bucket. These prefixes exercise the local provider policy. Use
   `BackupObjects` in `packages/backups/src/storage.ts` with the cell CA. A's writer uploads and A's
   separate reader downloads. Capture and download must match in nonzero length and SHA-256. A's reader
   must get HTTP 403 `AccessDenied` on B's known object and A's writer the same on an unused B
   key. B's equivalent credentials must succeed on those same requests. Missing controls,
   TLS errors and timeouts fail the run.
3. Use `scripts/build-backup-verifier.mjs --streamed` and set `imagePullPolicy: Never`. Resolve the
   pod's image with `crictl inspecti` and match its configuration digest to the recorded build.
   Match its built target to `deploy/backup-verifier/streamed-target.json`.
   Invoke `node /verifier/container-entry.mjs --bound` in a fresh non-root, network-denied pod
   with a read-only root, no service or token, and only an empty disk-backed `emptyDir` at
   `/scratch`. Use `verificationInput` to pipe manifest metadata, source node ID, recovery key
   and unchanged download bytes through stdin. Require exit zero and `readBackupVerificationResult`
   to accept a bound `passed` result with `activation: not_attempted` and the matching digest and
   length. A same-length byte flip in a second fresh pod must return `invalid/archive_digest_mismatch`.
   Require the Waitron verdict even if SQLite integrity passes. Keep secrets in private files
   or pipes, off argv, traces and logs. Delete owned fixtures and scratch on exit.

**Expected changes.** Zero product lines, 100–150 lines of rehearsal code in the script above,
zero separate test lines and 40–60 guide and backlog lines in `docs/local-deployment.md` and `docs/backlog.md`. Record pins and
redacted results. Cloud owns storage and the rehearsal. Waitron owns capture and restore checks.
Out of scope are catalogue, retention, controllers, tooling tests, activation, handover, fiscal
authority and production.
