# A2330 · Cloud step 2 addendum · Retry after a lost store reply

## Reuse search

`rg` found `#publishVenue` in `packages/backups/src/catalogue.ts:745–791`.
Reuse `stageReadable` for bounded reads and SHA-256 (`object-transfer.ts:60–113`)
and `putStaged` for create-only writes and conflict checks (`storage.ts:294–333`).

## Test first, then change venue-level publication only

- [ ] In `deploy/test-cloud/backup-publication.test.mjs:43–111`, lose the first reply.
  Watch the retry fail the new request count. Require one GET of `snapshots/<id>`,
  no incoming read or PUT, one pending point, cleanup after commit and no staging files.
- [ ] In `packages/backups/test/venue-service-backups.test.ts`, test streaming reads.
  Wrong size, same-size wrong digest, interruption, timeout or revocation during
  reading must leave both files untouched and no point. Test the fallback below.
- [ ] In `catalogue.ts:760–769`, after admission and the saved-point return, read
  the retained file first for streaming stores. Skip copying only if its bytes
  match the signed size and digest. Dispose every stage. Preserve the capture lock,
  all admission checks before and after storage, and the earlier of 45 seconds
  from request or 55 from signing. Rerun both tests.

Without `s3:ListBucket`, storage 403 can hide absence (`docs/aws-infrastructure.md:684–710`).
Only initial retained GET 404 or 403 falls back to checking `incoming/<id>` then
writing with `If-None-Match: *`. A 412 requires matching readback. Denied readback
stops publication. Keep account-server read/decrypt rights unchanged.

## Measure again before switch-on

Lane H’s 03:59 figures project **39.21 s** for five years. Reading takes 21.03 s
including 2.24 s hashing, sending 17.54 s. First store already checks once before
sending. Retry (54.33 s) can skip the incoming read and resend.

After D795 starts or a test server frees up, repeat the one- and two-year Linux
runs (`docs/local-backups.md:123–132`) in fresh processes. Separate first, retry
and readback timings and peak growth in resident memory, array buffers and private
disk. Reproject five years against <45 s per attempt, <384 MiB resident growth
and <128 MiB buffer growth (previous estimate 188 MB). Keep rollout off.

Land-check:
product: 10-120
tests: 20-200
files:
- packages/backups/src/catalogue.ts
- packages/backups/test/venue-service-backups.test.ts
- deploy/test-cloud/backup-publication.test.mjs
- docs/local-backups.md
- docs/backlog.md
- docs/backlog/data-lifecycle.md
- docs/superpowers/plans/2026-12-27-a2330-retained-retry.md
