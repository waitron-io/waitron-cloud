# D793 · Restore a live restaurant from a Cloud backup

## Reuse search

Source `~/waitron-campaign-j/queue.md:51–53`. Read lane B’s `a2322-d760-plan.md` §§4–7 first, then searched for `recoveryBackups`, `exportAvailable`, `requireConnectionProof` and “Upload a file”. Source review only, Cloud `0c33975cb`, Waitron `78949f9192`.

- **Extend only `/recover`.** Reuse lane E’s encrypted download, fresh sign-in and dated rows (D765/D769/D772, Cloud #1732, #1750, #1759) and Waitron’s file upload (A2323, #7315). These are on main. The joint restore remains open (`docs/backlog.md:149–156`).
- **Keep code approval separate.** The original trial covered checked test copies after box failure (`docs/superpowers/specs/2026-09-24-customer-recovery-design.md:10–22`). The portal filters, clears and rejects live selections or replacement replies (`apps/portal/src/recovery-screen.ts:12`, `app.ts:509`, `recovery-types.ts:38`). Removing the filter alone would strand the owner at reconnect.

## Current design

- No approved Cloud recovery drawing found. Use the existing page (`recovery-screen.ts:9–40`). Get the changed drawing approved before building (lane rule 5).
- Keep D772 round four, Live and Older (24 Dec, `2026-12-24-d772-restaurant.md:16,150–167`), and Setup’s `up-*` (24 Dec, Waitron `DESIGN.md:1997`). Neither covers the new link.

## Pieces used

- In `recovery-screen.ts` and `locale.ts`, scope “test venues only” to the code. Before code entry, including a signed-in visit without a request, show owners with a listed live restaurant **Restaurant backups** / **Copias de seguridad del restaurante**. Reuse the Account link pattern (`app.follow`, line 75) to open `/account/venues`. Pass no request or code. One restaurant opens directly (`app.ts:472–504`).
- Name **Restore from backup → Upload a file** in both languages beside the link. Keep the restaurant chooser, dated Download, loss warning, sign-in and errors (`installation-screen.ts:93–97,153`, `backup-screen.ts:38–61,77`). Only the box takes the master key or recovery pack (Waitron `apps/server/src/guide/en/backup-recovery.md:116–120`).

## What the server allows

- **Code.** With storage configured, trial mode refuses live snapshots and continuous copies with 403 `local_integration_only`. Customer mode allows checked version 2 snapshots for live and preparation venues, refuses continuous recovery and requires a matching replacement environment (`packages/backups/src/capture-config.ts:21`, `catalogue.ts:146–174`, `recovery.ts:223–249`, `recovery-request.ts:37,48–62`, `replacement.ts:31–32,95`). Keep the eight-digit code, stopped-box and loss confirmations, and separate replacement consent.
- **File.** Keep the same organisation owner check and fresh sign-in (passkey or authenticator enrolled, proof under ten minutes). Only encrypted export accepts live venues. Keep storage, private staging and access deadline checks, history and email (`packages/account-http/src/app.ts:192–195`, `backups.ts:33–36,78–82,107–112,164–166`, `packages/registration/src/connection-proof.ts:6–18`, `account-action-proof.ts:27–35`).

## Local checks for the build

1. First watch “Live owner reaches dated backups without approving recovery” fail in `recovery-scope-server-browser.test.ts`, then pass. Cover both sources, missing request, multiple restaurants, staff, Back and no approval sent. Check English and Spanish, light and dark, 390 and 1280. Preserve existing refusal checks.
2. Reuse `packages/account-http/test/backups.test.ts:488–554` and `pairing.test.ts:1272–1303`. With synthetic data, local storage and Mailpit, stop the old box, download a live file after proof, reject the wrong key, review mode, date and lost sales, then restore on an empty box. Approve **Connect** for the same venue. Check old access fails and the next scheduled copy appears beside the old one. D762 can finish Connect even if storage transfer fails (`docs/authenticated-captures.md:83–89`).
3. Record results in `docs/backlog.md`. Keep deployment closed pending provider permissions, restore credentials, box identity, release and fiscal checks. Continuous recovery still needs the failed restart and refresh journey to pass. Cloud approval cannot stop the old box or authorise trading (`docs/backlog.md:429–439`, `docs/backlog/data-lifecycle.md:29–32,111–119`, `docs/backlog/deployment-qualification.md:14–30`). No live step or deployment.

```
Land-check:
product: 8-24
tests: 25-75
files:
- apps/portal/src/recovery-screen.ts
- apps/portal/src/locale.ts
- apps/portal/test/recovery-scope-server-browser.test.ts
- docs/backlog.md
- docs/superpowers/plans/2026-12-27-d793-live-recovery.md
```
