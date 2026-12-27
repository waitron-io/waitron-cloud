# D793 · Restore a live restaurant from a Cloud backup

## Reuse search

Source `~/waitron-campaign-j/queue.md:51–53`. Read lane B’s `a2322-d760-plan.md` §§4–7 first, then searched for `recoveryBackups`, `exportAvailable`, `requireConnectionProof` and “Upload a file”. Source review only, Cloud `0c33975cb`, Waitron `78949f9192`.

- **Extend only `/recover`.** Reuse lane E’s encrypted download, fresh sign-in and dated rows (D765/D769/D772, Cloud #1732, #1750, #1759) and Waitron’s file upload (A2323, #7315). A live restaurant’s owner can already download a backup from Account and upload it to a new box. The recovery page omits this route. Keep eight-digit code approval for practice restaurants. The joint restore remains open (`docs/backlog.md:149–156`).
- **Keep code approval separate.** The original trial covered checked test copies after box failure (`docs/superpowers/specs/2026-09-24-customer-recovery-design.md:10–22`). The portal filters, clears and rejects live selections or replacement replies (`apps/portal/src/recovery-screen.ts:12`, `app.ts:509`, `recovery-types.ts:38`). Removing the filter alone would strand the owner at reconnect.

## Current design

- No approved Cloud recovery drawing found. Use the existing page (`recovery-screen.ts:9–40`). Get the changed drawing approved before building (lane rule 5).
- Keep D772 round four, Live and Older (24 Dec, `2026-12-24-d772-restaurant.md:16,150–167`), and Setup’s `up-*` (24 Dec, Waitron `DESIGN.md:1997`). Neither covers the new link.

## Pieces used

- Owners can already go through Account → Restaurants (`recovery-scope-server-browser.test.ts:63–66`). In `recovery-screen.ts` and `locale.ts`, scope “test venues only” to the code. Above code entry show **Restaurant backups** / **Copias de seguridad del restaurante** only to signed-in owners with a live restaurant still visible in Account (`canRevoke`, production, no `portalRemovedAt`, `installation-controller.ts:13`). Include an already signed-in visit without a request. Keep sign-in without a request returning to Account (`app.ts:885`).
- Reuse `app.follow` (screen line 75) for `/account/venues` without request or code. Keep the existing chooser for several restaurants and direct opening for one (`app.ts:472–504`). Keep dated Download, warning, proof and errors (`backup-screen.ts:38–61,77`). Proposed drawing text from the file steps (Waitron guides en:108–116, es:115–125)
  “On the new box, choose Restore from backup, then Upload a file.” / “En el servidor nuevo, elige Restaurar desde una copia de seguridad y después Subir un archivo.”

## What the server allows

- **Code.** With storage configured, trial mode refuses live snapshots and continuous copies with 403 `local_integration_only`. Customer mode allows checked version 2 snapshots for live and preparation venues, refuses continuous recovery and requires a matching replacement environment (`packages/backups/src/capture-config.ts:21`, `catalogue.ts:146–174`, `recovery.ts:223–249`, `recovery-request.ts:37,48–62`, `replacement.ts:31–32,95`). Keep the eight-digit code, stopped-box and loss confirmations, and separate replacement consent.
- **File.** Keep the same organisation owner check and fresh sign-in (passkey or authenticator enrolled, proof under ten minutes). Only encrypted export accepts live venues. Keep storage, private staging and access deadline checks, history and email (`packages/account-http/src/app.ts:192–195`, `backups.ts:33–36,78–82,107–112,164–166`, `packages/registration/src/connection-proof.ts:6–18`, `account-action-proof.ts:27–35`).

## Local checks for the build

1. **Before landing**, require lane H’s D795 joint local rehearsal for D101 (`docs/backlog.md:155–156`). With synthetic production data, local storage and Mailpit, stop the old box, download after proof, reject a wrong key, check date and loss, restore on an empty box, reconnect to the same restaurant and verify old access fails and the next copy arrives. Connect alone does not prove storage transferred (`docs/authenticated-captures.md:83–89`). This PR adds no rehearsal tooling.
2. Watch “Live owner reaches dated backups without approving recovery” fail in `recovery-scope-server-browser.test.ts`, then pass. Pass optional local `exitRanges` through `fixtures.ts:46` so Download appears. Check missing request, multiple restaurants, staff, removed restaurants, Back and no approval sent. Keep code refusals. Inspect English and Spanish, light and dark, 390 and 1280. Rerun Cloud export and reconnect cases (`packages/account-http/test/backups.test.ts:488–554`, `pairing.test.ts:1272–1303`). Record results in `docs/backlog.md`.

## Why deployment stays closed

| Limit | Still needed |
| --- | --- |
| Storage (`docs/backlog/data-lifecycle.md:26–32`) | Grant provider rights, request restore credentials at the separate service address and verify scheduled upload and restore. |
| Box identity (same file, 111–119) | Qualify current runtime, time, released image and fiscal authority. Cloud approval cannot stop the old box or authorise trading. |
| Continuous recovery (`docs/backlog/deployment-qualification.md:22–31`) | Diagnose the failed refresh and pass restart and refresh together. |

No live step or deployment.

```
Land-check:
product: 8-24
tests: 25-75
files:
- apps/portal/src/recovery-screen.ts
- apps/portal/src/locale.ts
- apps/portal/test/recovery-scope-server-browser.test.ts
- apps/portal/test/fixtures.ts
- docs/backlog.md
- docs/superpowers/plans/2026-12-27-d793-live-recovery.md
```
