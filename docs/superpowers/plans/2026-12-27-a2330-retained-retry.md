# A2330 · Cloud step 2 · Retry after a lost store reply

> 27 December 2026, 05:22. The lane H watcher split the retry from the
> larger-file trial. This branch keeps 512 MiB and the existing deadlines.
> The measurements below concern the separate trial. A retained file that
> differs from the signed metadata returns HTTP 409 through the capture route.

## Reuse search

Searching for `#publishVenue`, `stageReadable` and `putStaged` found the two admission
checks (catalogue.ts:745–791), bounded read and digest (object-transfer.ts:60–113)
and create-only write (storage.ts:294–333). Keep all three. Export storage.ts:377’s
status reader. Model both missing and denied reads without adding rights
(docs/aws-infrastructure.md:684–710). Watcher, Lane H questions.md, 27 Dec 03:59
cleared planning only. Nightly copies stay. Rollout stays off.

## One retained read on retry

- [ ] In backup-publication.test.mjs:43–111 lose the first reply. Watch the new
  count fail. Require one retained read on retry, no incoming read or write,
  exactly one point, incoming cleanup after commit and empty temporary storage.
- [ ] Extend venue-service-backups.test.ts:20 with streaming methods using
  `bufferObject` and HTTP errors with `$metadata.httpStatusCode`. Exercise both
  fallback codes below. Interruption, timeout, revocation and wrong size or digest
  leave both files untouched and no point. Check disposal and no second read.
- [ ] In catalogue.ts:760–769 after the saved-point return, streaming stores read
  `snapshots/<id>` first. Compare actual size and digest with signed values.
  Mismatch immediately raises `backup.object_conflict` as at storage.ts:327.
  Dispose on every path. Only an initial 403 or 404 falls back to checking the
  upload and writing with `If-None-Match: *`. On 412 require matching readback,
  even after 403. Keep both admission checks, lock and deadline. Rerun both files.

## Time and memory

Linux one/two-year projections at 8a222e724 for five years, in seconds.
First store 39.21 = read 21.03 (includes hashing 2.24) + send 17.54 + other 0.64.
One download, one hash and one upload. Overlapping them would send unchecked
bytes before local validation and depend on unproved storage checksum enforcement.
Leave that out. Retry could replace 54.33 with one retained read (about 20.5 plus
overhead), staging one file. Keep space for two on a write conflict (test:32).

Repeat both sizes on idle Linux (docs/local-backups.md:123–132, watcher 02:29).
Measure time, resident memory, buffers and disk by phase in fresh processes.
Collection timing may affect peaks. Reproject against 45 s, 384 MiB resident and
128 MiB buffers (previously 188 MB estimated). Report the highest phase and stop
for watcher review on excess or thin margin. Even 39.21 s fails with 15% slowdown.
These estimates cannot clear rollout.

Land-check:
product: 10-120
tests: 20-200
files:
- packages/account-http/src/captures.ts
- packages/backups/src/catalogue.ts
- packages/backups/src/storage.ts
- packages/backups/test/venue-service-backups.test.ts
- deploy/test-cloud/backup-publication.test.mjs
- docs/local-backups.md
- docs/backlog.md
- docs/backlog/data-lifecycle.md
- docs/superpowers/plans/2026-12-27-a2330-retained-retry.md
