# D820 · Show the name in the portal

## Reuse search

- `rg -in 'organis|organiz' apps/portal/src` found nine phrases per language in `locale.ts`. Their keys lead to the screens below. Reuse the nested value check in `locale.test.ts`.
- `rg -in 'organis|organiz' apps/portal/src/remote-screen.ts packages/remote-access/src/public-unavailable.ts packages/registration/src/{account-mail,relay-paid-templates,relay-staff-notices}.ts` found no matches. Leave those templates alone, including service emails (`account-mail.ts:333`).
- `rg -in 'organisation' docs/*.md` found Account, pairing, recovery and refusal guidance. Update cloud-signup-implementation.md:72–104,123,135 (including the refusal at 76), local-pairing.md:15 (leave Waitron’s step at 17), local-backups.md:440 and refusal-self-service-audit.md:53.

## Current design

The owner approved the [28 December 2026 layout](../specs/2026-12-28-portal-layout-design.md#business) that day at 18:06. It proposes removing the rename button. Keep it here. On 29 December 2026 at 15:52 the owner approved words only (“Yes, and land it (Recommended)”, relayed in campaign J questions.md at 15:52, D820). Follow Activity history in D813 (#1865, `d51e1f3e1`). A **business** (negocio) is the legal owner with the tax ID. A **venue** (local) is one restaurant.

## Pieces used

Edit English and Spanish values only in `apps/portal/src/locale.ts`. Let names stand alone. Keep stored names, identifiers, database, addresses, controls and permissions unchanged.

- `account-businesses-screen.ts` and `owner-recovery-screen.ts` use **Unnamed / Sin nombre** when the name is missing. Label rename **Name for all your businesses / Nombre para todos tus negocios**.
- Reuse **Name for all your businesses / Nombre para todos tus negocios** for registration, Remote access, box details and recovery (`account-businesses-screen.ts:39`, `installation-screen.ts:267`, `pairing-screen.ts:33`, `recovery-screen.ts:55,67`). Keep the legal business separate. Restaurants already uses business names (`installation-screen.ts:159`).
- Label the choice in `owner-transfer-screen.ts:27` **Businesses to transfer / Negocios que traspasas**. Tell the sender every business under the chosen name moves together. Tell the recipient in `screens.ts:165` the transfer includes every business listed in the offer (owner-transfer-screen.ts:14–15). Keep the invitation, 24 hours, loss of access and acceptance in Account.
- Say only what failed. For `businessMatchAmbiguous`, these details do not single out one registered business (account-businesses.ts:118–127). For `permissionBusiness`, this account cannot perform the action. Keep the controls in `permission-actions.ts`.

## Review decisions on 29 December 2026

Lane P and the watcher (16:22) chose **Businesses / Negocios** for choices and labelled details. Keep the longer label where you type the name. The single name stands alone on registration. Claude reproduced a tax number conflict, so the refusal says the details conflict with an existing registration. The guide corrections below include the owner instructions Claude found.

## One pull request after D813

- [ ] **Red.** Add “Portal text uses names in both languages” to `locale.test.ts`. Reject organisation, organization and organización, including plurals and capitals, in values only. Change only exact bilingual text in `account-businesses-browser` (rename), `pairing-choice-browser` (approved details) and `owner-transfer-browser` (first-time recipient). See each fail on the old text.
- [ ] **Green.** Change the nine pairs and repeat both checks. Run `pnpm --dir apps/portal exec node --test test/locale.test.ts`. Before each browser pass run `pnpm --dir apps/portal build`, then run the three files below from the portal with `node --test --test-concurrency=1` against disposable PostgreSQL. List changed checks in the PR.
- [ ] Check English and Spanish, light and dark, at 390 and 1280 pixels. Have lane P read the pages once before push. Update the guides below and record local results and what remains open in `docs/backlog.md:137`.

```
Land-check:
product: 18-60
tests: 12-24
files:
- apps/portal/src/locale.ts
- apps/portal/test/locale.test.ts
- apps/portal/test/account-businesses-browser.test.ts
- apps/portal/test/pairing-choice-browser.test.ts
- apps/portal/test/owner-transfer-browser.test.ts
- docs/cloud-signup-implementation.md
- docs/local-pairing.md
- docs/local-backups.md
- docs/local-monitoring.md
- docs/local-remote-access.md
- docs/operations-status.md
- docs/refusal-self-service-audit.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-29-d820-portal-words.md
```
