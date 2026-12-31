# D847 · Menu descriptions and fresh suggestions · Lane J

## Reuse search

Read Cloud `758c2cd5f` for [Waitron A2736 part 3, “New work behind it”](https://github.com/clintongormley/waitron/blob/main/docs/superpowers/specs/2026-12-31-a2736-translations-one-at-a-time-design.md#new-work-behind-it).

- `rg -n 'missing|planBatches|reviewInput' packages/translation/src` found a queue accepting one row (`job-body.ts:37–49`). Extend its “missing” check to all requested languages everywhere, including failures and collection from stored jobs (`worker.ts:14`, `job-store.ts:61–63`, `collect-page.ts:12`).
- `rg -n 'maxJob|4194304|maxCollect|5000000,146|maxSubmitRequestBytes' packages/translation/src packages/account-http/src packages/registration/migrations` found separate byte limits and a stored spending estimate. Keep both.

## Proposed Cloud contract

**Older boxes** send names only, with `existing` and `missing`. Preserve strict v1 parsing, prompts, batch numbering and results for queued, interrupted and completed jobs. Keep signed envelopes and replies at v1.

**Job body v2** adds three required keys per row, e.g. `"field":"description","again":["en"],"improveMain":false`. Give each name and description a unique `ref` in the same family. Descriptions need nonblank source text in `existing`. Request only distinct enabled languages. Use `missing` for blanks, `again` for saved translations outside the main language and `improveMain: true` only for saved main text. Reject mismatches. Translate all sends only blanks without suggestions (`again: []`, `improveMain: false`). Waitron excludes inherited and locked targets.

**Limits.** Keep 2,113,536 request bytes, 1 MiB per job, 1–1,000 rows including context, 1–20 languages, 128 characters per ref or family and 300 saved name examples. Use JavaScript string length. Allow 1–2,000 for descriptions both ways. Keep 1–500 for names, staff names and non-null categories.

**Monthly cost.** Count one unit per requested row across languages, including Suggest again. Name plus description costs two, context zero. Use this count for progress, reservations and `fits`. Keep the initial US$0.000146 estimate per row. Check actual spending against US$5 per venue per UTC month before each attempt (`job-store.ts:30–40`, `worker.ts:142–152`).

**Both passes.** Record `translate-all-v2`. Split even large families at 90 rows or 80,000 possible output characters, repeating heads as context only. Keep the 4 MiB AI reply limit. Draft faithful descriptions without inventing ingredients or claims. Improve spelling or clarity without changing meaning. Review drafts alongside originals. Mark only unrequested originals as fixed. Enforce targets and lengths in both passes. Keep valid drafts if review fails. Return suggestions by ref and language in `names`, empty for placeholders. Reserve v2 `corrections` for staff spelling notes. Waitron decides what to save.

## Fail first, then rerun each layer

- [ ] `job-body`, `batching`, account HTTP `translation` — signed mixed jobs, repeats alone, main alone, invalid targets, size boundaries and large families.
- [ ] `prompt`, `reply`, `batch-runner` — fake replies for both versions, protected languages, oversized drafts and failed review.
- [ ] PostgreSQL `billing-allowance-translation`, `worker` — exact fits, one debit on retry, v1 restart and partial failure. `collect-page` — whole results or failures once in submit order across repeatable 16 MiB pages.

Document both versions. Keep `outbound-disabled.test.ts` passing and the `test-box-worker` trial v1-only. No real AI in tests or venue activation. Trial descriptions and improved names with the owner before launch. Whoever lands second integrates D846 consent.

Replace only **Rota solver (paid)** in `docs/backlog/service-candidates.md:12` with the [Waitron design](https://github.com/clintongormley/waitron/blob/main/docs/superpowers/specs/2026-12-31-rota-planner-design.md), time limit measured on Cloud machines, price and monthly allowance. No planner work.

<details><summary>Land-check for one Cloud pull request</summary>

```text
Land-check:
product: 160-280
tests: 220-380
files:
- docs/superpowers/plans/2026-12-31-d847-translations.md
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/backlog/translation.md
- docs/backlog/service-candidates.md
- packages/translation/README.md
- packages/translation/src/job-body.ts
- packages/translation/src/machine.ts
- packages/translation/src/service.ts
- packages/translation/src/job-store.ts
- packages/translation/src/batching.ts
- packages/translation/src/prompt.ts
- packages/translation/src/reply.ts
- packages/translation/src/worker.ts
- packages/translation/src/collect-page.ts
- packages/translation/test/job-body.test.ts
- packages/translation/test/batching.test.ts
- packages/translation/test/prompt.test.ts
- packages/translation/test/reply.test.ts
- packages/translation/test/batch-runner.test.ts
- packages/translation/test/billing-allowance-translation.test.ts
- packages/translation/test/worker.test.ts
- packages/translation/test/collect-page.test.ts
- packages/translation/test/test-box-worker.test.ts
- packages/account-http/test/translation.test.ts
```

</details>
