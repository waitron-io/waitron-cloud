# D660 held-list control implementation plan

The 29 November nightly passed nine of ten cases. The held storage LIST went through after Litestream acknowledged stop, and both the writer and storage sides settled successfully. A separate LIST arrived after SIGTERM. Its writer-side transfer ended in `transport-error` after the writer exited zero. The earlier PUT diagnostic came from the preceding passing case. The five preceding nightlies passed this shard. [Nightly 46259863948, job 141336918107](https://github.com/waitron-io/waitron-cloud/actions/runs/46259863948/job/141336918107)

The October merge failed in the same case on LIST attempt one. That log lacks stop ordering, so keep D391’s investigation open. [October job 122627856885](https://github.com/waitron-io/waitron-cloud/actions/runs/40631222000/job/122627856885)

The November ordering points to the fixture’s SIGTERM overlapping the retention sweep after the held reply. On checksum-verified Litestream 0.5.17 for macOS, a disposable 25 ms pause before SIGTERM let two lower-level LISTs through after acknowledgement and hit the existing affected-request cap. Under that same timing, configuring one intermediate level made the snapshot assert two late requests against its expected one. An empty levels list passed with one late admission under both the widened and original timing. Litestream checks snapshot retention before listing intermediate levels and always supplies level zero for the write-ahead log (WAL). [Retention loop](https://github.com/benbjohnson/litestream/blob/v0.5.17/store.go#L778-L798), [Level configuration](https://github.com/benbjohnson/litestream/blob/v0.5.17/cmd/litestream/main.go#L535-L548).

The goal is for the genuine held-list case to measure one post-stop admission, with both request counters and the existing deadlines checked.

## Fixture repair

- [ ] **Red.** After Claude’s plan review and watcher clearance, try one success case in `scripts/cloud-cost/litestream-held-list-evidence.test.mjs`. Reuse its process stand-in. Complete the held LIST, then send a lower-level LIST before zero exit when intermediate levels are configured, including by default. Assert process success and `afterStop.lateAdmissions === 1` from the real meter. Run the focused Node command below and save the failure from the extra LIST before editing the fixture. If the stand-in needs more setup than the behavior it tests, use the bounded native before/after experiment with the existing one-request checks and keep the 25 ms probe out of CI.
- [ ] **Green.** Set top-level `levels: []` in `scripts/cloud-cost/fixtures/litestream-list-control.mjs`. Keep WAL, snapshots and the actual stop acknowledgement in the case. Preserve all existing checks, guard, cap, timeouts, retry behavior, storage accounting and runtime code. Run the focused Node file and confirm exactly one named native test passed on Linux.

  ```sh
  node --test scripts/cloud-cost/litestream-held-list-evidence.test.mjs
  node scripts/cloud-cost/conformance.mjs \
    --only stack-conformance.test.mjs \
    --pattern '^genuinePinnedLitestreamCountsHeldMetadataAfterValidatedRuntimeStop$'
  ```

- [ ] **Finish.** Append a short labelled November recurrence to D391 in `docs/backlog.md`. Run `finish-branch`, wait for the selected PR checks, then land and verify the exact merge’s checks. Run `gh workflow run nightly.yml --ref main` and verify `stack-conformance.test.mjs` shard 2/3 passes in that run. [Merge evidence](../../ci-merge-evidence.md)

Estimate zero runtime lines, 1–3 fixture lines, 15–25 test lines (zero with the native probe), and 3–5 backlog lines. Plan body is about 25 lines.
