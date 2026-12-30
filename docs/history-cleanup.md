# Bound management history

The Cloud management database keeps retry results and operational history so a lost reply does not repeat a sensitive action. Keeping every terminal row forever creates a different problem: tables and indexes grow even when the number of live customers does not.

Use the history cleanup command to remove old transient records after you have chosen the retention cutoffs for your deployment. The command uses your cutoffs for general history and applies fixed retention periods to paid venue mail when you enable that category. It performs a dry run unless you explicitly apply the policy.

## Create a policy

Put exact cutoff timestamps in a JSON file:

```json
{
  "cutoffs": {
    "sessions": "2026-01-01T00:00:00.000Z",
    "signupRequests": "2026-01-01T00:00:00.000Z",
    "passwordResetRequests": "2026-01-01T00:00:00.000Z",
    "signInChecks": "2026-01-01T00:00:00.000Z",
    "emailCodes": "2026-01-01T00:00:00.000Z",
    "webauthnCeremonies": "2026-01-01T00:00:00.000Z",
    "pairingRequests": "2026-01-01T00:00:00.000Z",
    "registrationOperations": "2025-10-01T00:00:00.000Z",
    "emailDeliveries": "2026-01-01T00:00:00.000Z",
    "backupJobs": "2026-01-01T00:00:00.000Z",
    "recoveryHistory": "2025-10-01T00:00:00.000Z",
    "backupTombstones": "2025-10-01T00:00:00.000Z"
  },
  "chunkSize": 100
}
```

These timestamps are examples, not recommended retention periods. Choose them from your legal, security, support and customer-deletion policies. Omit a category when you have not made that decision. The command rejects future dates, dates without an explicit timezone and chunk sizes outside 1 through 1,000.

## Preview and apply

Apply the current migrations, set `DATABASE_URL`, then preview the policy:

```sh
pnpm db:migrate
pnpm history:cleanup -- --policy ./history-cleanup.json
```

The JSON receipt reports `eligible`, `blocked`, `deleted` and `hasMore` for each enabled category. `blocked` counts rows retained by a dependency rule, such as an open incident or backup-job reference; it does not count rows temporarily locked by a worker. A dry run always reports zero deletions and leaves the database unchanged.

A backup's verification evidence also retains its job. To remove that evidence,
you must enable both `backupJobs` and `backupTombstones`, and both cutoffs must
permit removal. Recovery references, active work and missing usage records keep
the backup's history. Cleanup removes the point, evidence and completed job
together; if any child row is busy, it leaves the whole point for a later pass.
This prevents a cleanup from erasing the evidence that still protects a retained
copy. Key retirement continues to count retained captures and points even when
their latest check is unavailable.

When the counts match your policy, apply one bounded chunk per category:

```sh
pnpm history:cleanup -- --policy ./history-cleanup.json --apply
```

Repeat the same command until every category reports `hasMore: false`. Keep the policy and receipts with your operational change record. If a live worker holds an eligible row, cleanup skips it and a later run can collect it.

An applied deletion cannot be rolled back after the transaction commits. Restore the management database from its normal backup if you applied the wrong cutoff. Always keep the first run as a dry run and review it before adding `--apply`.

## What each category removes

- `sessions` removes ended or expired management sessions after WebAuthn ceremony and authenticator enrolment references are gone. Authenticator history has no approved deletion policy yet, so its referenced sessions remain blocked even after confirmation or cancellation. The browser and device of a sign-in do not wait for this command: the account server empties them about a minute after the sign-in ends or runs out, at most 1,000 a minute, and leaves the rest of the row.
- `signupRequests`, `passwordResetRequests`, `signInChecks` and `emailCodes` remove consumed or expired token rows, but not while their encrypted email is pending or processing.
- `webauthnCeremonies` removes consumed or expired five-minute challenges.
- `pairingRequests` removes completed or expired matching-code requests.
- `registrationOperations` removes completed or expired connection requests and old installation replay results.
- `emailDeliveries` removes terminal outbox metadata and its service-alert delivery link. For a report or contact message, the record of its form goes too, so it leaves the `reports` list. It retains pending or processing mail, delivery links for open incidents, the outcome of a recorded menu block's email and sent warnings for live account recovery attempts.
- `backupJobs` removes completed jobs. Pending, running and failed jobs remain available to workers or explicit retry.
- `recoveryHistory` removes closed, expired recovery operations after their approved request and completed replacement reference. An incomplete replacement blocks deletion.
- `backupTombstones` removes database metadata for objects that the backup worker already deleted. Any recovery or backup-job reference blocks deletion, so include `backupJobs` with a suitable cutoff when old completed jobs should be removed first. Current backup points are outside this category. Use a cutoff at least eight days old. A good copy that its owner deleted keeps counting in the [backup alarms](authenticated-captures.md#delete-the-copies-an-owner-orders) until a newer copy has a check result, so removing its record sooner can bring back an email about an older refused copy.

- `relayAdmissionCounters` removes only expired recipient and restaurant counters and their
  empty windows, using PostgreSQL time and the admission lock. The chunk size counts
  both counters and windows. It never removes live budgets, messages or replay
  records. Include an explicit cutoff when you want idle relay schemas cleaned;
  normal admission also prunes expired rows before reserving a budget.

- [`paidRelayDeliveries`](#paid-venue-mail) removes old paid delivery details and expires paid address blocks.

The command does not delete current incident, monitor or probe rows. Those tables keep one current row per venue, route or incident kind. It also leaves installation revocations, hostname changes and security audit data alone because their retention needs a separate policy.

## Paid venue mail

In Test Cloud’s venue-level mode, the continuous email worker prunes paid relay
history at startup and again 24 hours after each pass. It uses PostgreSQL time
and removes up to 100 records per transaction so delivery can continue between
batches. If a batch cannot make progress or a pass fails, the worker logs it
and tries in the next daily pass.

When you enable the paid relay in Spain, render the country deployment with
`paidMailCleanup: true`. The pinned `registration-worker` image must include
`packages/registration/src/paid-mail-cleanup-cli.ts`. One worker runs the same
startup and daily cleanup against the country database. The country render
scales the worker to zero when you omit the option or set it to `false`.

From the repository root, render with your saved Spain infrastructure handoff
and release image pins.

```sh
node --input-type=module -e '
  import { readFileSync } from "node:fs";
  import { renderDeployment } from "./deploy/kubernetes/render.mjs";
  const [infrastructure, release] = process.argv.slice(1).map(file => JSON.parse(readFileSync(file, "utf8")));
  console.log(JSON.stringify(renderDeployment(infrastructure, release, { paidMailCleanup: true }), null, 2));
' es-01-handoff.json release-v1.json
```

In the output, `country.yaml` contains the `paid-mail-cleanup` deployment with
`replicas: 1`. The tree digest covers the new deployment at either scale.

For a manual run, set `cutoffs.paidRelayDeliveries` to the time you want to clean up through, with
an explicit time zone. Use the current UTC time for a daily run. Enable this
category only where you operate the paid venue relay. Use a policy like this:

```json
{
  "cutoffs": {"paidRelayDeliveries": "2026-12-01T00:00:00.000Z"},
  "chunkSize": 100
}
```

Each send becomes eligible after 31 days, and each feedback record after 31
days from receipt. A send and its recipient links stay while recent feedback
or a block needs them. A failure stays on the box’s list for its existing 31-day
window. For terminal mail with no provider attempt, Cloud uses the handoff
deadline as the start of the 31 days.

Cloud expires an independently proven paid hard bounce, complaint or provider
suppression observation after 12 calendar months in UTC from its event time.
Each expired event counts once, even when it blocked several key versions for
the same address. Other causes still block the address, including Amazon’s own
list. Each email's [two records](transactional-email-relay-contract.md#limits-records-and-abuse)
and unlinked receipt IDs remain for replay and deduplication.

Preview before applying. `eligible` counts records you can remove in the
current state. Removing a record can make another record it relied on eligible
in a later batch. Use the same cutoff until `hasMore` is false. A later run can
collect records that still have references today.
