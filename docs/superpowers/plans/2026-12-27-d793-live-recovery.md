## Reuse search

**D793 · Restore a live restaurant by code.** Owner, 27 December 11:19, “Only the code” (lane J `queue.md:51–53`, `questions.md:852–853`). Source reading only. Cloud `953721a22`, Waitron `84f0e28225`.

- Read lane B’s `a2322-d760-plan.md` §§4–7 first. Its owner download requires fresh password and code, logging and email (52–55). Lane E owns PRs 5–6 (B `queue.md:49`). Leave that route alone. No **See backups** page.
- Searched `snapshotCheck`, `requireConnectionProof`, `managedCloud` and `replacementEligible`. Keep both approvals. Extend Setup and Cloud’s chooser.

## Current design

- Keep `/recover` and Dashboard reconnection as built. No approved redraw found. Take wording or screen changes to lane P first.
- Keep Setup’s `before-cloud-*` (13 December), `check-*` and `done-*` (23 December) with later corrections (Waitron `DESIGN.md:5327–5345`).

## Pieces used

1. **Restore from Waitron Cloud → Start Cloud recovery → Open Waitron Cloud**. Sign in as owner, enter eight digits, choose the restaurant, confirm the old box has stopped and accept losing later changes. Approve. Reuse fields, warnings, dates, refusals and buttons in portal `recovery-screen.ts:24–75` and `account-action-proof-screen.ts:7–18`.
2. **Check approval** on the box. Choose a checked copy by date. Enter its master key or recovery pack locally. **Review backup**, check Live, confirm no newer working box, spares off and no competing restore. **Restore backup**, confirm time if asked and restart (Setup `cloud-restore-screen.ts:312–438`, Waitron `guide/en/backup-recovery.md:128–166,243–267`).
3. As manager, **Cloud services → Request reconnection → Open Cloud**. As owner use the original code, check both boxes and confirm replacement separately. **Check reconnection** on Dashboard (`guide/en/backup-recovery.md:314–322`). Check missing sales, pair the till and sell when Waitron permits. Cloud cannot stop another box or authorise sales.

## PR 1 · Waitron — let a blank box restore Live

Setup defaults an unset mode to practice (`deploy/README.md:1163–1167`, `packages/db/src/deployment.ts:20–22`). Cloud restore saves that default and refuses a live copy (`boot-setup.ts:120–126`, `cloud-recovery.ts:317,676`, `restore-gate.ts:25–30`).

Only on unconfigured Setup, reuse file restore’s `copy` mode. Bind the validated archive’s mode to its request and copy before staging. Carry it through restart and reporting (`cloud-recovery-v2.ts:205–220`, `restore-request.ts:349,641–646`, `node-entry.ts:745–754,866–871`). Keep explicit mismatches refused both ways.

Keep fresh local manager checks (`cloud-api.ts:83–99,307–326`). Remove “test” from `strings.ts:863`, translations and guides. First fail then pass “Blank box restores Live and reports it” in `cloud-recovery-v2.test.ts` and `restore-request.verification.test.ts`. Repeat for practice, changed copy and conflicting restart.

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
- apps/dashboard/src/screens/cloud-services-screen.test.ts
- docs/backlog/box.md
```

## PR 2 · Cloud — offer Live and finish reconnection together

With storage configured, `NODE_ENV=production` selects customer mode. It admits Live and Preparation, version 2 snapshots only. Trial refuses Live with 403 `local_integration_only`. Venue approval alone releases no copy. The box selects a compatible checked snapshot (`packages/backups/src/capture-config.ts:19`, `catalogue.ts:163–190`, `recovery-request.ts:37,48–68`, `recovery.ts:186–200,223–249,395–414`).

- Signal customer mode by response header on successful owner replies (`account-http/src/recovery.ts:24–38`, portal `api.ts:118,202`). Preserve exact bodies and trial rules when absent. Share one owner filter between `recovery-screen.ts:12` and `app.ts:499`, which hide and clear Live. Offer Live and Preparation for customer snapshots. Require this box’s `checked` result for Live approval by venue. Clear stale selections and consent. Correct both languages (`locale.ts:146–148,631–633`).
- Keep passkey or authenticator enrolment and proof under ten minutes, including the recovery-code fallback. Accepted work rechecks the saved session (`app.ts:724–732`, `registration/src/connection-proof.ts:6–31`, `account-action-proof.ts:27–39,62–79`).
- Dashboard offers reconnection instead of Connect (`cloud-services-screen.ts:1070–1135`). The portal rejects live proposals and completions (`recovery-types.ts:3,38`). Accept production only for customer snapshots. Match the confirmed environment too (`recovery-controller.ts:59–81`). Keep the same signed-in owner, code and separate consent without a second fresh proof. Preserve source, environment and storage checks, revocation and key rotation (`account-http/src/recovery.ts:47–51`, backups `replacement.ts:55–65,91–100,125–139`).

First fail then pass “Live owner reconnects after a lost reply” in `recovery-scope-server-browser.test.ts`. Keep trial 403 and `recovery-response-boundary.test.ts:73` rejecting unmarked replies. Cover staff, other owners, expired proof, incompatible copies, continuous recovery and changed proposals. Inspect English and Spanish, both themes, 390 and 1280.

```
Land-check:
product: 25-75
tests: 90-220
files:
- packages/account-http/src/recovery.ts
- packages/account-http/test/recovery-v2.test.ts
- apps/portal/src/api.ts
- apps/portal/src/app.ts
- apps/portal/src/recovery-*.ts
- apps/portal/src/locale.ts
- apps/portal/test/recovery-*.test.ts
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-27-d793-live-recovery.md
```

## Before either lands · D795

Lane H’s `receipts/d795/walk-0358.md:8–14` used a pending file and Connect. Rehearse both candidates locally with imitation storage, recovery keys, Mailpit and filing blocked. Make synthetic Live sales before and after a worker-checked snapshot. Stop the original. Use the code on a blank box. Prove wrong-key refusal, correct loss, restart, same restaurant, old access denied, cash sale and another checked upload without reprovisioning. Managed restore omits `backup.env`. Use **Change the backup key** with the master key if needed (`restore.ts:664–669`, `backup-config.ts:155–180`, `backup-api.ts:517–543`).

The original trial covered test boxes after failure (`2026-09-24-customer-recovery-design.md:10–22`). Provider permissions, scheduled upload and restore, released image, clock and fiscal authority remain unproved (`docs/backlog.md:441–452`, `backlog/data-lifecycle.md:119–127`). Continuous recovery awaits restart and refresh (`backlog/deployment-qualification.md:14–31`). No live step or deployment.
