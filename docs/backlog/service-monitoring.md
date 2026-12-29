# Service monitoring

Check representative operations from outside the affected cell; track errors, response times,
queued work, backup freshness and capacity.

Built locally: the [monitor](../local-monitoring.md) with bilingual incidents and service alerts you can switch off,
the public/staff route probe with its cookie and address-policy checks, the
[custom DNS notice](../local-monitoring.md#run-the-monitor), quiet periods and one reminder
([design](../superpowers/specs/2026-10-13-monitoring-quiet-escalation-design.md), both timings off
by default), and the aggregate [operations collector](../operations-status.md). None of it is
production alerting or a recovery guarantee. SMTP uncertain acceptance can still duplicate a
notice.

**Decisions.** The owner approved the full [D103 C39 threshold design](../superpowers/specs/2026-10-22-cloud-monitoring-thresholds-design.md)
on 2026-10-22 around 08:35 for planning only. The
[C39 plan](../superpowers/plans/2026-10-22-cloud-monitoring-thresholds.md) is published for owner
plan approval; implementation is unbuilt. The exact daily schedule, first monitored group and
separate build authority remain gated, and new database work must recheck active reservations.
The [C41 release/upgrade proposal](../superpowers/specs/2026-10-22-cloud-release-upgrade-design.md)
is unapproved and unbuilt; C60 compute is separate. D104's [incident runbook](../incident-response.md)
is a documented procedure and host proposal only; hands-on setup needs separate owner authority,
including any paid service.

**Open:**

- D104: phone provider and independent delivery-failure handling, account and page setup, supplier
  metadata review, live outage and coverage-gap proof. D102: effective provider permissions,
  independent alerts and live qualification ([offline validation](../ses-feedback-qualification.md)).
- Production observation, collection, retained time series, alerting, the terminal-delivery
  cutoff, and repeating the collection receipt and aggregate checks in the selected environment.
- External representative checks and the C39 quiet/reminder, escalation and cohort-pause policy.
- Live DNS, external IPv4-only and translated routing, loopback reachability, the broader policy
  for special-purpose allocations inside global unicast space, production shutdown of probes and
  real database failures.
- Gateway replacement: the [measurements](../gateway-reconnection-measurements.md) are single local
  observations. Waitron needs a scoped automatic appliance trigger and a joint
  outage/active-connection proof; choose and prove the launch recovery target before promising
  availability.

## Silent box warning

The [silent box warning](../local-monitoring.md#when-a-box-stops-calling-cloud)
stays off in production. Owners with no saved preference now qualify for warnings,
including those whose boxes have been silent for months.
The same switch enables [weekly backup emails](../local-monitoring.md#when-a-weekly-backup-is-overdue)
for restaurants using weekly backups. Before enabling both, confirm with the owner
whether Cloud should email owners when the box can also email managers.
Before enabling it, check the public readiness address from the monitor's network.
A working readiness page can miss an outage affecting only box calls. Measure the
quarter-hour history reads with longer histories, decide how to handle old silences
and history cleanup, then connect both workers to the switch.

## Alerting, paging and the status page

**Production monitoring, alerting and the status page — DESIGNED AND APPROVED (2026-10-24).**
The [design](../superpowers/specs/2026-10-24-cloud-monitoring-alerting-status-design.md) was
approved by the owner for building and rehearsing locally; the paging, outside-machine and
Anthropic accounts, and any spending, need a separate go-ahead (its section 16). It changes
C39 and D104 where its section 3 says: the owner is paged after an AI investigation or at
15 minutes, by a text then a phone call; the status page updates itself; an on-prem box
going quiet never pages. Built locally: [report receivers and private reader](../box-error-reports.md),
the [status-page generator and first-update rehearsal](../incident-setup.md), phone adapters
and signed callbacks against fake providers, and
[collector measurements](../operations-status.md#collect-status-in-the-local-deployment) with
explicit settings. It pages nobody and opens no work items. Waitron's
opt-in, sender and report form are built ([#4025](https://github.com/clintongormley/waitron/pull/4025),
[#4098](https://github.com/clintongormley/waitron/pull/4098), [#4104](https://github.com/clintongormley/waitron/pull/4104)).
Open: Waitron's "can trade" check and updater holding a version; the triage agent and D101's
AI gate for its inputs; trial-derived targets and hosted measurements (here `rule="slow"`
names the design's long-window rule); matched-window error shares once real reports exist;
Verified-health wording, live status publication and later updates, account setup,
supplier review, spending approval and outage/delivery/coverage drills. The
[owner setup checklist](../incident-setup.md) creates no account or service.
