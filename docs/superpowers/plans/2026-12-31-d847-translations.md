# D847 · Menu descriptions and fresh suggestions · Lane J

## Reuse search

Read Cloud `758c2cd5f` for [Waitron A2736 part 3, “New work behind it”](https://github.com/clintongormley/waitron/blob/main/docs/superpowers/specs/2026-12-31-a2736-translations-one-at-a-time-design.md#new-work-behind-it).

- `rg -n 'missing|planBatches|reviewInput' packages/translation/src` found a queue accepting one row (`job-body.ts:37–49`). Extend its “missing” check to all requested languages everywhere, including failures and collection from stored jobs (`worker.ts:14`, `job-store.ts:61–63`, `collect-page.ts:12`).
- `rg -n 'maxJob|4194304|maxCollect|5000000,146|maxSubmitRequestBytes' packages/translation/src packages/account-http/src packages/registration/migrations` found separate byte limits and a stored spending estimate. Keep both.

## Proposed Cloud contract

**Older boxes** keep the exact v1 names-only body, prompts, batches and results, including on restart. Signed envelopes and replies stay v1. Body v2 keeps the other keys. Each row adds `again` and `descriptionOf`. For Spanish as main and English enabled, an example `items` array is

```json
[{"ref":"p","family":"p","kind":"product","category":null,"staffName":"Pan","existing":{"es":"Pan","en":"Bread"},"missing":[],"again":["es","en"],"descriptionOf":null},
 {"ref":"d","family":"p","kind":"product","category":null,"staffName":"Pan","existing":{"es":"Con aceite"},"missing":["en"],"again":[],"descriptionOf":"p"}]
```

- Request distinct enabled languages only. `missing` selects blanks. `again` selects saved texts, including the main language only when improvement is wanted. Reject mismatches. Translate all selects only blanks without suggestions. Waitron omits inherited and locked targets.
- A description needs a nonblank source and points to its own unique name row of the same kind and family, even for a section. Allow that name as context. Keep the existing kinds, with Waitron supplying descriptions only where the item owns one. Keep refs unique. Count and collect each requested ref once, in submit order.
- Keep 2,113,536 request bytes, 1 MiB per job, 1–1,000 rows including context, 1–20 languages, 128 characters per ref or family and 300 saved name examples. Waitron sends larger menus in successive jobs. Keep 1–500 for names, staff names and categories. Use 1–4,000 for saved descriptions and replies (JavaScript string length). Reject longer replies through existing batch retries. Waitron leaves longer descriptions out.

**Monthly limit.** One unit per requested row across languages, including repeats. Name plus description costs two, context zero. Use this count for progress, reservations and `fits`. Keep the stored estimate for both versions (US$0.000146 per text today) and stop at recorded monthly spending as today. Measure in the owner's trial before changing the rate.

**Both passes.** Record `translate-all-v2`. Keep the other v1 rules. Only for languages in `again`, the instructions below replace rules 1 and 7 and the review rule protecting given names. Keep all other saved texts fixed. Keep names in their existing family batches. Split description batches at 90 rows or 12,000 characters summed over targets using main text length (else first saved, else staff name), carrying name and family context without repeat requests. Send an oversized single row alone. Check against the 120-second and 4 MiB limits in trial.

> Write only requested languages. Use the saved original as the source even when improving it. Improve clarity or spelling without changing meaning. Keep good wording unchanged. Keep close to the original length. Translate descriptions faithfully. Preserve quantities, warnings and allergens. Invent no ingredients or claims. Review against the original under the same rules.

Enforce targets and lengths twice. Keep valid drafts if review fails. Return suggestions by ref and language in `names`, empty for placeholders. Keep spelling corrections for staff and unrequested saved names. Only Waitron can apply them.

## Fail first, then rerun each layer

- [ ] `job-body`, `batching`, HTTP `translation` — signed mixed jobs, repeats alone, main alone, invalid links and targets, boundaries and large families.
- [ ] `prompt`, `reply`, `batch-runner` — fake replies for both versions, protected languages, corrections, oversized drafts and failed review.
- [ ] PostgreSQL `billing-allowance-translation`, `worker` — one v2 count including repeats and context, v1 restart and partial failure. `collect-page` — one v2 count across pages.

**Before use.** Document both versions. No venue activation or real AI in tests. Keep outbound disabled. Document that no v2 job goes to the test box until the consent wording covers descriptions (D848). With the owner, extend quality/trial.ts for v2, score both recorded sets and grade new descriptions, repeats and improved names before enabling them (translation README, Quality harness).

Replace only **Rota solver (paid)** in docs/backlog/service-candidates.md with the [Waitron design](https://github.com/clintongormley/waitron/blob/main/docs/superpowers/specs/2026-12-31-rota-planner-design.md), time limit measured on Cloud machines, price and monthly allowance. No planner work.

<details><summary>Land-check for one Cloud pull request</summary>

```text
Land-check:
product: 125-240
tests: 150-310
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
- packages/account-http/test/translation.test.ts
```

</details>
