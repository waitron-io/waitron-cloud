# Deployment qualification by feature

Each feature below passed local checks and none is qualified against the selected deployment.
Keep the existing permission, wait and retry rules when you qualify a path.

| Feature | Local check | Still to qualify |
| --- | --- | --- |
| Installation | `node --test apps/portal/test/installation-transport-boundary.test.ts` | Server permissions, local confirmation and live delivery. |
| Pairing | `node --test apps/portal/test/pairing-transport-boundary.test.ts apps/portal/test/pairing-retry-clock.test.ts` | Server permissions, local confirmation and live delivery, and the [continuous-recovery journey](#pairing-and-continuous-recovery). |
| Alert preferences | `node --test apps/portal/test/alert-transport-boundary.test.ts apps/portal/test/alert-retry-clock*.test.ts` | Server authority, deployed browser integration and production mail delivery. |
| Translation consent | See [translation](translation.md#translation-consent-deployment-qualification) | Server authority, deployed browser integration and translation release checks. |
| Diagnostic download | `node --test apps/portal/test/diagnostic-transport-boundary.test.ts` and `node --test apps/portal/test/diagnostic-account-fencing.test.ts` | Server redaction, genuine browser file downloads and production-network behaviour. |
| Usage | See [usage metering](usage-metering.md#usage-deployment-qualification) | Server authority and production metering, before you use totals for billing or enforcement. |
| Backup catalogue | `node --test apps/portal/test/backup-transport-boundary.test.ts apps/portal/test/backup-retry-clock.test.ts` | Server permissions, deployed browser integration, computer sleep and genuine restore or recovery. |
| Recovery | `node --test apps/portal/test/recovery-transport-boundary.test.ts` and `node --test apps/portal/test/panel-retry-clock.test.ts` | Server permissions and genuine restore or recovery. |
| Remote hostname save | `node --test apps/portal/test/remote-transport-boundary.test.ts` | Live DNS, certificate issuance, browser integration and deployment, and the [joint checks](#remote-hostname-save). |
| Remote status and DNS preview | `node --test apps/portal/test/remote-read-transport-boundary.test.ts` | Live DNS, certificate issuance, browser integration and deployment. |

The backup catalogue and recovery checks grant no activation authority or proof that the old
server has stopped.

## Pairing and continuous recovery

Qualify the combined continuous-recovery journey through its final source restart and refresh;
preserve its existing checks and keep that service unavailable. The next slice starts with an
isolated restart/refresh diagnostic. On 14 November 2026,
with the pinned native candidate and both image variables set,
`node --test scripts/test-cloud-paid-continuous-recovery.test.mjs` failed at
`integration.command_failed:client-refresh` after 259 seconds, which does not establish a cause.
If `TEST_CLOUD_INTEGRATION_IMAGE` or `TEST_CLOUD_INTEGRATION_WAITRON_IMAGE` is unset,
that test skips itself.

### Before enabling live recovery (A2330)

Start with the isolated restart and refresh check. Keep continuous recovery unavailable
until the [full pairing journey](#pairing-and-continuous-recovery) passes.
The [local live recovery checks](../../packages/backups/test/continuous-recovery.test.ts)
cover selecting a live copy by code, renewing temporary access and switching to
a checked scheduled copy. They also check that the warning clears when a signed
live copy goes from two minutes ahead to one minute ahead.
Before enabling live recovery, rehearse a full restore
in Test Cloud with temporary access that cannot write or delete (A2330).
Check the newest upload time against real storage in that rehearsal. Keep the
[Spain configuration](../../deploy/kubernetes/render.test.mjs) off until a backup worker checks scheduled copies and [Billing](billing.md) applies service changes.
Include [resuming live uploads on the replacement](venue-registration.md)
with temporary access in that rehearsal.
The older two-restaurant run stops at `scripts/test-local-backups.mjs:523` because it expects `secrets/backup.env` among the unpacked files while Waitron reports sealed recovery data (`apps/server/scripts/cloud-backup-fixture.ts:133–152` at `126e901474`).

## Remote hostname save

Production installation refusal remains in place. The single-suffix trial completed
staging and real issuance, trusted browser sign-in from outside the home network, and automatic
app and tunnel restart. Reboot, renewal, revocation, offline sales and connected-machine
isolation still need joint qualification. Cross-suffix moves also need it: the retained staff
hostname and the destination-derived challenge name currently differ, so keep that production
renewal and routing gate open. Permission and retry rules remain in force.

## Public browser check

Qualify the public browser check against the supported browsers and production
networks before public exposure. Local HTTP, script and Chromium checks do not
discharge that deployment gate.

## Public gateway limits (D191)

The [limits guide](../local-remote-access.md#measure-shared-public-traffic-limits)
documents the implemented source policy and its native checks. Its 2026-09-30
receipt remains a historical measurement, not deployment qualification.

Before public deployment, qualify fairness for customers sharing IPv4 addresses
or IPv6 networks, including IPv4-to-IPv6 translation. Many distinct networks can
still exhaust all 4,096 source buckets and refuse new callers until expiry. Choose
and test admission under that pressure. Per-venue fairness, coordinated
limits across gateways and HAProxy connection- and request-table pressure remain open. Check HAProxy's
IPv6 counting with real IPv6 traffic; it is tested only with addresses sent through a trusted proxy.

## Pairing refusals

Local Chromium checks cover changing the
business on the same request after the owner sees a mismatch (D764). Going live has its
own business check and still gives the general refusal for a wrong business. An owner who
chose the right business is told when the venue is already live, for a test box or a second
go-live request (D773).
