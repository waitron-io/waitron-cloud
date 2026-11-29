# D660 held-list control repair

The 29 November nightly passed nine of ten cases. The held storage LIST completed on both sides after Litestream acknowledged stop. A second LIST arrived after SIGTERM, and its writer-side transfer failed after the writer exited zero. The prior five nightly shards passed. Two recent failures of the same pull request shard stopped at archive setup before tests ran. [November nightly](https://github.com/waitron-io/waitron-cloud/actions/runs/46259863948/job/141336918107), [PR shard one](https://github.com/waitron-io/waitron-cloud/actions/runs/42476868840/job/128720111318), [PR shard two](https://github.com/waitron-io/waitron-cloud/actions/runs/42469021899/job/128695488451)

The October merge failed on LIST attempt one at the idle check. Its log lacks the stop ordering that identifies the November failure as a second LIST after stop. Leave the October cause open in D391. [October merge job](https://github.com/waitron-io/waitron-cloud/actions/runs/40631222000/job/122627856885)

The goal is for the genuine held-list case to measure its single intended post-stop admission. Litestream 0.5.17 reads an explicit empty levels list, retains level zero for the write-ahead log and runs its snapshot monitor separately. The snapshot sweep skips level zero. The separate periodic retention check first ticks after 15 seconds, beyond the fixture’s 7.5-second watchdog. [Config parser](https://github.com/benbjohnson/litestream/blob/v0.5.17/cmd/litestream/main.go#L589-L638), [level list](https://github.com/benbjohnson/litestream/blob/v0.5.17/cmd/litestream/main.go#L535-L548), [monitor startup](https://github.com/benbjohnson/litestream/blob/v0.5.17/store.go#L196-L224), [monitor interval](https://github.com/benbjohnson/litestream/blob/v0.5.17/store.go#L63-L67), [first tick](https://github.com/benbjohnson/litestream/blob/v0.5.17/store.go#L589-L607), [snapshot sweep](https://github.com/benbjohnson/litestream/blob/v0.5.17/store.go#L778-L798)

- [ ] **Red.** Use the recorded native experiment on the genuine fixture. At normal timing on macOS, seven of 20 old-fixture runs reproduced the November failure at the snapshot check. To isolate the effect of the levels setting, the scratch experiment widened the window between release and SIGTERM by 25 ms. With default levels the existing cap refused further admissions. With exactly one intermediate level, the writer exited zero and the snapshot check saw two late admissions where it expected one. The same experiment with an empty levels list passed with one. Keep the scratch delay and level probes outside CI.
- [ ] **Green.** After watcher clearance, set top-level `levels: []` in `scripts/cloud-cost/fixtures/litestream-list-control.mjs`. Explain in one comment that releasing the held snapshot LIST must not start lower-level retention work during the stop. Retain the genuine stop acknowledgement, audits, assertion counts, guard, cap, timeouts and cleanup. Run the focused Node evidence file and the unpaused native case on the Linux test box.

  ```sh
  node --test scripts/cloud-cost/litestream-held-list-evidence.test.mjs
  node scripts/cloud-cost/conformance.mjs --only stack-conformance.test.mjs \
    --pattern '^genuinePinnedLitestreamCountsHeldMetadataAfterValidatedRuntimeStop$'
  ```

- [ ] **Finish.** Add the November ordering to D391 in `docs/backlog.md`. Use the normal branch review and verify the exact merge. Run `gh workflow run nightly.yml --ref main` and check the cost shard 2/3. The native before-and-after establishes the effect of the change. The manual run checks it in normal CI. [Merge evidence](../../ci-merge-evidence.md)

Estimate 2–3 fixture lines, no new permanent test or runtime lines, and 3–5 backlog lines.
