# D793 · Restore a live restaurant by code

## Reuse search

Owner 11:19, “Only the code” (J `queue.md:51–53`, `questions.md:852–853`). Watcher clearance 11:40. Cloud `953721a22` source only. Waitron `84f0e28225` references from the plan and watcher.

- Leave downloads to E (B `queue.md:49`, PRs 5–6). B’s `a2322-d760-plan.md` §§4–7, lines 52–55 require the restaurant owner, fresh password and code, logging and email. No **See backups** page.
- Reuse `managedCloud`, `snapshotCheck`, `requireConnectionProof` and **Connect to Cloud**. `packages/backups/test/replacement.test.ts:417–441` checks Connect with replacement pending, refusal of the old proposal and another upload.

## Current design

- Keep `/recover` and Dashboard’s reconnection card. Take wording and screen changes to lane P first.
- Keep Setup’s `before-cloud-*` (13 December), `check-*` and `done-*` (23 December) with later corrections (Waitron `DESIGN.md:5327–5345`).

## Pieces used

1. **Start Cloud recovery → Open Waitron Cloud**. As owner, enter eight digits, choose the restaurant, confirm the old box stopped and accept losing changes since the backup. Approve and stay signed in (`recovery-screen.ts:24–75`, `account-action-proof-screen.ts:7–18`).
2. **Check approval**. Choose a checked copy by date. Enter the master key or recovery pack locally. Check Live, newer boxes stopped, spares off and no competing restore. Restore and restart (`cloud-restore-screen.ts:312–438`, `guide/en/backup-recovery.md:128–166,243–267`).
3. Manager requests reconnection. Owner checks both boxes using the original code and confirms separately. **Check reconnection**, reconcile sales, pair the till and check time and local permission to sell (`guide/en/backup-recovery.md:314–322`).
4. Check the schedule. Restore omits `backup.env`. If the key is missing, use **Backups → More → Keys and backup check → Change the backup key** with the master key (`restore.ts:664–669`, `backup-config.ts:155–180`, `codes.ts:2879`, `guide/en/backups.md:65`).

**Finish replacement within an hour of approval.** Cloud checks expiry at request and confirmation (`011_managed_backups.sql:46`, `replacement.ts:36–39,98,131`).

## PR 1 · Waitron — let a blank box restore Live

Blank Setup defaults to practice and rejects Live (`deployment.ts:20–22`, `boot-setup.ts:120–126`, `cloud-recovery.ts:317,676`, `restore-gate.ts:25–30`). Only there, reuse file restore’s `copy` mode. Bind the validated mode to request and copy before staging, through restart and reporting. Reject explicit mismatches both ways (`cloud-recovery-v2.ts:205–220`, `restore-request.ts:349,641–646`, `node-entry.ts:745–754,866–871`).

Dashboard hides Connect when `replacementEligible` is true (`cloud-services-screen.ts:1077`). Eligibility ignores expiry (`cloud-replacement.ts:370–377`). Show **Connect to Cloud** beside **Request reconnection** on that card (about ten lines). Keep fresh manager checks (`cloud-api.ts:83–99,307–326`). Take “Reconnect this restored box to its existing Cloud restaurant.” to P first (`strings.ts:863`, translations and guides).

First fail then pass “Blank box restores Live and reports it” in `cloud-recovery-v2.test.ts` and `restore-request.verification.test.ts`. Repeat for practice, changed copy and conflicting restart. Add “Connect stays available when replacement is offered” in `cloud-services-screen.test.ts`. **Land when green.** The portal still blocks Live.

```
Land-check:
product: 35-100
tests: 65-160
files:
- apps/server/src/boot-setup.ts
- apps/server/src/cloud-recovery*.ts
- apps/server/src/restore-request*.ts
- apps/server/src/node-entry.ts
- apps/server/src/guide/*/backup-recovery.md
- apps/dashboard/src/i18n/strings.ts
- apps/dashboard/src/i18n/strings/cloud*.ts
- apps/dashboard/src/screens/cloud-services-screen.ts
- apps/dashboard/src/screens/cloud-services-screen.test.ts
- docs/backlog/box.md
```

## PR 2 · Cloud — offer Live and complete reconnection

**Build now.** Customer mode admits Live and Preparation for version 2 snapshots only. Approval lets the box choose a compatible checked copy (`packages/backups/src/catalogue.ts:163–190`, `recovery-request.ts:37,48–68`, `recovery.ts:223–249,395–414`).

- Offer owners Live snapshots on `/recover`. Keep Account selection separate and continuous recovery test-only (`app.ts:180–187,499`, `recovery-screen.ts:12–22,68–73`). Update the signed environment and scope in `docs/waitron-integration-contract.md:679,1463`. No new header.
- Use **Restaurants** / **Restaurantes** on the page and menu, singular where needed (`locale.ts:159–160,170,189,205,424,644–645,655,674,690,909`). Shorten `recoveryLocal` to “Planned handover is not available yet.” / “El traspaso planificado aún no está disponible.” Reserve `recoveryTestOnly` for trial refusal (147–148,632–633).
- Approval requires passkey or authenticator enrolment and proof under ten minutes old. Keep the recovery-code fallback. Signing out can block the restore report (`app.ts:724–732`, `registration/src/connection-proof.ts:6–31`, `account-action-proof.ts:27–39,62–79`).
- Accept production snapshot proposals and completions (`recovery-types.ts:3,38`). Confirmation already covers the whole proposal. Replies must match the old installation, node and both keys (`recovery-controller.ts:59–61,81`). Keep the same owner, code and separate consent without another fresh proof. Preserve revocation and key rotation (`account-http/src/recovery.ts:47–51`, `replacement.ts:55–65,91–100,125–139`).

**Portal tests.** First fail then pass these checks. Inspect English and Spanish, both themes, 390 and 1280.

- In `recovery-select-browser.test.ts`, “a stale production source” (141–149) keeps the Live snapshot on return without submitting. “hides an unoffered stale” (150–160) shows snapshot approval controls and hides Live continuous approval. In `environment` (161–172), switching to production keeps the snapshot selected. Permission loss, organisation change and removal still clear selection and both confirmations.
- `recovery-scope-server-browser.test.ts:58,67–93` offers Live. Show the trial’s 403 `local_integration_only` even during the snapshot check (`recovery.ts:515–531`, `recovery-controller.ts:41–44,97`). Store nothing. Account cannot approve. Add “Live owner reconnects after a lost reply” in customer mode.
- `recovery-response-boundary.test.ts:73` accepts production snapshot replies and rejects unknown environments and production continuous replies.

**Existing server tests.** Leave expired proof and incompatible copies to `packages/backups/test/recovery-v2.test.ts:231,263` and other owners to `replacement.test.ts:272–284`.

```
Land-check:
product: 25-75
tests: 90-220
files:
- apps/portal/src/app.ts
- apps/portal/src/recovery-*.ts
- apps/portal/src/locale.ts
- apps/portal/test/recovery-*.test.ts
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-27-d793-live-recovery.md
```

## Before PR 2 lands · D795

Lane H used a file and Connect (`receipts/d795/walk-0358.md:8–14`). The watcher reports a cash sale. Rehearse **by code** locally with imitation storage, recovery keys, Mailpit and filing blocked. Make synthetic Live sales before and after a checked snapshot. Stop the original. On a blank box verify wrong-key refusal, expected loss, restart, reconnection to the same restaurant, old access denied, cash sale and another checked upload without reprovisioning. Stop on fiscal refusal (`docs/backlog/data-lifecycle.md:124–126`). Repeat, letting approval expire before reconnection, then use **Connect to Cloud**.

**Before switching on for customers**

- Release compatible boxes. Configure backup storage or recovery returns 503. Verify the account server runs with `NODE_ENV=production`, which sets `customerSnapshotsOnly`. Any other value selects trial (`account-http/src/server-cli.ts:97–103`, `backups/src/capture-config.ts:7–19`, `account-http/src/recovery.ts:24–29`).
- Provider permissions, scheduled upload and restore, released image, clock and fiscal authority remain unproved (`docs/backlog.md:441–452`, `backlog/data-lifecycle.md:119–127`). Continuous recovery awaits restart and refresh (`backlog/deployment-qualification.md:14–31`). No live step or deployment.
