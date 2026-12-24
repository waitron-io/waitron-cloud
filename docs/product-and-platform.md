# Waitron Cloud: product and platform discussion

Status: brainstorm, 2026-09-22. The product requirements below come from the owner.
The platform structure and customer model include proposals for discussion; confirmed
requirements are identified below. Remote access and backups are the agreed initial
services. The first integration milestone is agreed below; detailed implementation,
deployment architecture and pricing remain to be decided.

## The product

Waitron Cloud is a commercial, closed-source product. You can subscribe from your
existing Waitron installation to services that connect, protect and extend your venue.
You can also run Waitron itself in the cloud. A business with several venues can
manage them centrally.

Confirmed product principle: make as much as possible self-service, with the aim of
operating without a dedicated support team. You should be able to set up services,
manage accounts and billing, diagnose common problems, restore backups and cancel
services without staff intervention. Build clear status, actionable errors, guided
recovery and safe retries into those flows so you can resolve routine problems yourself.

Staff support is an exceptional fallback. Existing staff permissions and approved
support-access policies define how that fallback works; they do not imply that routine
customer journeys require staff or that a staffed support service is promised.

The owner wants customers divided into small deployment groups, called mini-zones,
across multiple availability zones. This should let operators upgrade a small group,
contain failures and move groups between hosts. The proposed residency policy is to
keep each country's customer data in that country. Spain is the confirmed first
deployment country and AWS the first provider. Keep the design able to support other
countries and Google Cloud later. AWS Europe (Spain) `eu-south-2` and Google Cloud
Madrid `europe-southwest1` are documented regional candidates. The
[launch evidence boundary](launch-evidence.md) records the current provider facts and
the service, contract and live checks still required before provisioning.

These are product requirements and proposed policies. They are not claims that every
country imposes the same legal storage obligation.

## Services a venue can buy

Remote access and backups are selected as the initial services. The wider catalogue
below describes possible scope; it does not set subscription plans or commit every
listed capability to the initial release.
The complete earlier inventory is in the [service inventory](reference/2026-08-29-cloud-services-inventory.md).

| Service family | What you get |
| --- | --- |
| Remote access | Reach the venue's dashboard and public pages from outside its network, with managed names and certificates. |
| Backup and recovery | Continuous SQLite backup through Litestream, retained snapshots, visible backup freshness and a tested restore procedure. |
| Cloud failover | Bring up a cloud primary after an on-prem primary fails, then return to the venue when appropriate. Promotion authority remains a design decision. |
| Hosted Waitron | Run a dedicated Waitron instance in the cloud, with local hardware integration where needed. |
| Bookings and ordering | Public table bookings, online ordering, digital menus and pay-at-table pages. |
| Fiscal archive | Retained invoices and associated records, export, and access granted by the owner to an advisor or tax authority such as AEAT. |
| Analytics and reporting | Search and analyse venue data, receive scheduled reports, and compare or aggregate several venues. Elasticsearch or a similar system is a candidate. |
| Multiple venues | Central visibility, catalogue and configuration distribution, and group management. |
| Menu translation | Missing-name suggestions with owner consent, human review in Waitron and a per-venue safety cap. Cloud runtime is implemented locally; quality and joint qualification remain open. Translation stays off except for the separately scoped [owner's demo-menu trial](../packages/translation/README.md#try-the-owners-demo-menu); ordinary-client and production refusals remain. |
| Messages and notifications | Administrative emails, receipts, booking messages and mobile notifications, with preferences and delivery status. |
| Monitoring and upgrades | Venue health, alerts, version visibility and controlled automatic upgrades. |
| Further candidates | Loyalty and gift cards, opening-hours publishing, delivery and accounting integrations, forecasting, benchmarking and managed device enrolment. |

The older inventory also records excluded or conditional ideas. Hardware fulfilment,
operating mailboxes and a booking marketplace should not silently become commitments
through this list. Pricing, support scope and operating costs need their own decisions.

## Initial product focus

Design the first experience for an owner with one venue, or several venues in the
same city. You connect your venue, enable remote access and backups, and can see
whether those services are working. Adding another venue should follow the same
simple flow.

Confirmed remote-access scope includes both owners and staff using Waitron remotely
and customers reaching public pages such as menus and bookings. The proposed access
model preserves Waitron's permissions for staff and exposes the intended public pages
to customers. The owner's 2026-10-21 addition to published #265 includes menus,
online bookings/orders and table-QR ordering with the Cloud step soon after go-live,
not go-live itself. The [D88 access proposal](superpowers/specs/2026-10-21-cloud-hosted-venue-design.md#reach-cloud-and-the-devices-in-your-venue)
and single [public access/A951 contract home](waitron-integration-contract.md#public-access-and-a951-proposed)
keep exact routes/assets, bilateral acceptance and owner design approval open.

Confirmed initial availability policy: temporary unavailability is acceptable when
the venue server or its internet connection is down. This applies to staff access
and public pages, including bookings. The initial remote-access service depends on
the venue being online; serving cloud copies and accepting bookings while it is
offline remain future capabilities. Show a clear temporary-unavailability message
as the proposed customer experience. The independent Cloud management portal remains
available for account and service management, subject to its own availability.

Confirmed compromise: public pages terminate HTTPS in Cloud for bot and web-request
inspection, with an encrypted onward connection to your venue. Staff access uses a
separate hostname and TLS passthrough, keeping request contents encrypted until they
reach the venue. Cloud can inspect public-page traffic, including booking submissions;
staff request contents remain outside that inspection path.

Protect both entry points before forwarding traffic, with different controls. Public
access can use bot challenges and request-level limits. Staff passthrough can use
network filtering and connection limits; application-level checks run at the venue.
It therefore cannot offer the same cloud request inspection as public access.
The exact controls and capacity limits remain to be selected and tested.

The public route must expose only the intended public functionality. Define and test
hostname, route and session separation so it cannot become an alternative path into
staff functions. Prevent direct routes that bypass the intended protection, and monitor
rejected traffic and false positives. The gateway software and provider services remain
implementation choices. [Nginx documents TLS passthrough](https://nginx.org/en/docs/stream/ngx_stream_ssl_preread_module.html);
[AWS documents web-request inspection](https://docs.aws.amazon.com/waf/latest/developerguide/waf-chapter.html).

The initial backup service provides automatic continuous backups, retained snapshots,
visible backup health and a tested self-service restore path, with staff intervention
as an exceptional fallback. The recovery model below defines the purpose of each backup type;
the starting snapshot schedule and retention policy are recorded below.

Keep the underlying organisation and legal-business model able to represent larger
customers from the outset. Detailed international administration, separate-approver
workflows and ownership transfers can be designed when needed; they should not
complicate the usual owner-led setup.

## First working milestone

Confirmed milestone: prove the initial services with two test venues sharing one
cell. This is an integration milestone, with these steps in order:

1. Connect a venue from Waitron. Verify the owner's Cloud and local permissions,
   assign its names and issue credentials limited to that venue.
2. Provide public access through cloud inspection and staff access encrypted to the
   venue. Test that neither venue can reach the other's services and that public
   routes cannot expose staff functions.
3. Send backups directly to object storage, independently of the remote-access
   gateway. Show the latest recoverable time in the Cloud portal.
4. Restore onto a replacement server from both a continuous backup and a retained
   snapshot. Include a restore with the continuous backup data absent.
5. Replace the gateway and verify that both venues reconnect without changing their
   customer-facing addresses. Measure the interruption and confirm backups continue.

Start by specifying how to connect and replace a venue server, and how to revoke
an installation's Cloud access. Inspect
Waitron's tunnel and recovery components for reuse against its current SQLite design;
their existence does not establish compatibility with this milestone. Cloud owns
registration, routing, storage access and service status. Waitron owns the local
integration and the rules for activating a recovered server. Record the shared
contract and verification responsibilities before implementation. The
[integration contract](waitron-integration-contract.md) is the implementation proposal
for those exchanges and the first registration slice. It targets the current SQLite
implementation; registration can proceed independently of the storage engine landing.

## Domains, certificates and local access

**Owner requirement, 2026-10-21:** venue devices default to Waitron's `.local`
address with its existing local CA and client trust setup. This supersedes the
earlier preference for a registered staff hostname as the everyday LAN address.
Keep local access direct, without a Cloud redirect, WAN dependency or certificate warning
bypass. Publicly trusted `.local` certificates are not supported; local
trust and fresh-device offline operation must be qualified with Waitron.

Provide assigned or customer-owned registered DNS names for Cloud access. The
certified **staff** hostname is an alternative to reach an actual active on-premises
or hosted server through TLS passthrough; its private key stays at that endpoint.
A Cloud-only primary has no local server for `.local` to discover and cannot trade
offline without a separately approved fenced promotion. Do not start a competing
local writer to hide loss of the Cloud path.

Customers use a different stable per-venue **public** hostname with live DNS and
certificates. Cloud terminates public HTTPS, then uses encrypted WireGuard plus
verified HTTPS to the active on-premises box, or an isolated encrypted private cell
path to a hosted target. The proposed joint route manifest restricts functions,
methods, normalized paths, hosts, tenants and sessions; staff and public cookies
stay separate. No offsite order/booking acceptance or blind mutation retry is added.
Payment-provider/webhook scope remains separate from excluding physical terminal ports.

The proposed certificate flow keeps staff private keys on the venue server and uses
DNS validation, with Cloud managing the validation records. Custom domains can
delegate the certificate-validation records. Let's Encrypt supports
[DNS validation and delegation](https://letsencrypt.org/docs/challenge-types/)
without requiring a publicly reachable web server.

Optional certified LAN path: use local DNS overrides so the registered staff hostname
resolves directly to the venue server on the LAN and to the passthrough gateway
over the internet. The venue serves a certificate for that hostname in both cases.
Public customer pages retain their separate hostname and cloud HTTPS termination.
This option does not replace the `.local` default or establish device trust.

If you select this option, choose a setup path that fits your router and devices. Use a hostname
override or domain-specific forwarding where supported. Google Wifi documents custom
DNS-server selection rather than individual overrides, so it may need a local DNS
service that answers Waitron names and forwards other queries. That would make other
network DNS queries depend on the service too. Document the setup and recovery steps
before offering it as a self-service path. See [Google's DNS settings](https://support.google.com/googlehome/answer/6274141?hl=en)
and [rebinding protection](https://support.google.com/googlehome/answer/9144137?hl=en).

Test local resolution and trusted HTTPS on freshly started devices during an internet
outage, including router filtering and devices that use their own DNS settings. The
router/device configuration, address stability and resolver failure behaviour remain
implementation work. For an active local server, test the `.local` default separately
from this optional registered-name path. No offline trading is promised for a Cloud-only primary.

Agreed evaluation: test the Plex approach as an additional option that may reduce
customer configuration. A public hostname resolves to the venue's private LAN address,
and the venue serves a publicly trusted certificate for that name. The client must
select the local or remote connection address; public DNS does not automatically
change its answer based on whether the client is inside the venue.

This remains an optional candidate, not the everyday default. Verify router rebinding
protection and fresh-device connections after
internet loss and DNS-cache expiry before claiming a complete solution. See
[Plex's secure-connection guidance](https://support.plex.tv/articles/206225077-how-to-use-secure-server-connections/)
and [Waitron's existing LAN HTTPS investigation](https://github.com/clintongormley/waitron/blob/main/docs/superpowers/specs/2026-09-08-handheld-app-store-and-kiosk-findings.md).

The [shared access proposal](waitron-integration-contract.md#public-access-and-a951-proposed)
links the `.local` and certificate references and names A951 as the Waitron lasting
tunnel/certificate client dependency, whose accepted implementation pin is still required.
Reading these sources supplies no browser, offline or production receipt. No
implementation or provider work starts before owner design approval.

## Backups and self-service recovery

Confirmed recovery model: you normally restore the most recent recoverable version
from the continuous Litestream backup. Retained snapshots serve as point-in-time
archives and as a fallback if the continuous backup data disappears. A snapshot must
remain restorable without the continuous backup data it is intended to protect against
losing. Storage layout, deletion permissions and retention need to preserve that
independence. The local proof now restores both paths independently with scoped
storage authority; the selected provider must pass the same checks.

Confirmed starting snapshot policy: take daily snapshots and retain them for 30 days,
and retain monthly snapshots for 12 months. Offer longer paid retention for snapshots
you select. This gives you automatic history without having to configure a schedule,
plus a way to preserve a particular recovery point for longer.

Validate storage costs before setting prices. The time of day, monthly selection rule,
missed-snapshot handling, extended-retention terms and cancellation behaviour still
need to be defined. Continuous-backup retention is separate from retained snapshots.
Waitron's existing topology proposes hourly stream snapshots with 30 days' retention;
carry that forward as the working baseline to validate, rather than treating it as
unspecified. It remains a design proposal, not a measured recovery promise.

Confirmed safeguard: while your backup subscription remains active, automatic cleanup
must preserve the last verified snapshot even after its normal retention period ends.
If new backups stop, show that snapshot's recovery timestamp and clearly mark backup
health as out of date. A newer snapshot must pass verification before it can replace
the protected copy. Define and test verification, including a failed new snapshot and
an interruption during cleanup. This exception governs automatic expiry; explicit
deletion and subscription cancellation still need their own policies.

You can restore onto a replacement server yourself without waiting for staff approval
or assistance, subject to your account's recovery permissions.
The agreed journey is to install Waitron, sign into Cloud, choose your venue and
restore its backup. The agreed interface defaults to the latest recoverable
continuous backup and lets you explicitly choose a retained snapshot. Show the
recovery point's time before confirmation, so falling back to older data is visible.

Show the last successful backup and alert when backups stop. Prove the recovery path
by restoring onto a replacement machine, including a separate test with continuous
backup data missing. This verifies the intended snapshot fallback before offering it
to customers. Cloud owns backup selection and access; coordinate installation and
safe activation of the replacement with Waitron's recovery logic.

### Recovery keys and existing Waitron designs

Confirmed default: Cloud-managed backups, including retained snapshots, support
recovery through your authorised Cloud account without requiring a separately saved
encryption key. Cloud must protect and supply the recovery secrets needed by an
authorised replacement even when the original server is lost. The recovery service
therefore has the technical ability to unlock these backups. Staff access still
requires the agreed approval and audit controls; service access does not grant staff
routine access to customer data.

24 December 2026: restoring a retained snapshot also needs the venue's master key, from its recovery pack
([contract](waitron-integration-contract.md#the-mark-in-each-backup)). Cloud's key opens the database copy,
but not the sealed `secrets.env` or `backup.env`.

This builds on existing Waitron decisions. The continuous stream uses provider
encryption under a per-venue key, and the cloud-node design assigns vault-key delivery
to a Cloud secrets service using machine identity. The new decision extends managed
recovery to the Cloud backup service and its retained snapshots. Exact key storage,
rotation, authorisation and recovery delivery remain implementation work.

Customer-managed archives retain their existing owner-held recovery-key model. That
path already exists in Waitron's design; it is not a future Cloud feature. Subscribing
must not silently transfer custody of keys for those archives. The older shared-store
assumption that Cloud never holds recovery keys no longer governs managed Cloud
recovery. The [design reconciliation](documentation-ownership.md#backup-and-recovery-design-reconciliation)
records the source decisions and their scope.

Keep backup encryption keys, application vault keys, machine credentials and staff
TLS private keys distinct in the integration contract. Authorising managed recovery
does not settle which individual secrets are captured or change the proposed
venue-only custody of staff TLS private keys. Define per-secret capture, delivery
and replacement rules, and test recovery without the original server or a saved
backup key (a retained snapshot also needs the venue's master key). The backup format and module restore hooks remain Waitron's responsibility.

## Venue identity and server replacement

Confirmed model: a venue keeps its identity when you replace its server. Register
each replacement as a distinct installation with fresh machine credentials. Restoring
backup data must not automatically grant two installations authority to act as the
venue's active primary. Use Waitron's ownership and recovery rules for activation.
The fresh Cloud installation and its credentials must be mapped to Waitron's node
identity rules for the selected restore path. They do not require every archive
restore to generate a new Waitron node id.

Confirmed replacement journey: support planned hardware upgrades and recovery after
server failure from the outset, sharing the same guided flow wherever possible.
The venue, subscription and customer-facing addresses carry across automatically.

1. Install Waitron on the replacement and sign into Cloud with recovery permission.
2. Choose your existing venue and **Replace server**.
3. Select the recovery point, defaulting to the latest continuous backup, with a
   retained snapshot available as an explicit alternative.
4. Restore and verify the data before enabling trading.
5. Complete the handover under Waitron's recovery rules, retire the old server's Cloud
   credentials and move remote access to the replacement.

For a planned replacement, coordinate stopping writes on the old server and taking
a final backup. The replacement must include that final backup before activation;
an earlier restore may need to be refreshed. Show the handover progress so you know
when trading is paused and when the replacement is ready.

For failure recovery, show the backup timestamp and require you to confirm that the
old server is taken out of service before activating the replacement. Follow Waitron's
recovery rules for any other local servers that could become primary. The flow must
make any potential loss of changes after the recovery point clear.

Both paths need tests for interrupted handover and a returning old server. The exact
protocol and order of activation, credential retirement and route changes remain to
be specified with Waitron; this journey does not establish that they happen atomically.

Cloud service access and authority to trade locally are separate concerns. Revoking
a server's Cloud credentials is not proof that it has stopped serving the venue
offline. Waitron's [recovery design](https://github.com/clintongormley/waitron/blob/4ce2db502173d87d14d2e1aad5dc92b19be38363/docs/superpowers/specs/2026-09-16-sqlite-litestream-topology-design.md)
sections 5.1 and 5.3 describe human-authorised replacement and the risk of an old
primary continuing while disconnected. These are design constraints to implement
and test, not evidence that the Cloud replacement flow already works.

Define how Cloud verifies installation ownership, handles repeated or concurrent
requests, retires old credentials and resumes interrupted replacement. Include a
returning old server in the tests. Revoking an installation's Cloud access means
withdrawing its gateway and storage permissions, for example after theft or retirement.
For revocation outside replacement, the effects on subscriptions, retained backups
and reconnecting remain a product decision. This describes an operation to design,
not a requirement for a separate everyday "disconnect" button.

## Proposed customer and identity model

Start with a business account that subscribes and pays, people who belong to it, and
venues to which those people have permissions. Keep the business account distinct
from each taxpayer's legal identity, each venue, and the machines running that venue.
Confirmed requirement: one organisation must support several legal businesses with
different tax identities, potentially across countries, from the beginning. Most
customers will have one legal business. Create your account first. Register
your first business, accept a handover or file a venue through Waitron setup.
Each venue belongs to a legal business, which belongs to an organisation.

Confirmed requirement: a venue belongs to one Cloud organisation at a time. The
process for transferring a venue between organisations remains future design work.

A person could manage several businesses, and a business could give an accountant,
manager or other member different access to different venues. A cloud account,
a local staff identity and a box's machine credential need explicit relationships.
Matching email addresses alone must not grant access to a venue.

Confirmed identity boundary: your Cloud login is distinct from your local Waitron
staff login. Restaurant staff do not need Cloud accounts to use the till. As an owner
or manager, you can explicitly link your identities and use one Cloud login to manage
several venues, subject to your permissions. The linking mechanism remains to be
designed; an identity link must not itself grant additional permissions.

Waitron Cloud staff and administrators also need logins and permissions. This is a
confirmed requirement. The proposed model separates customer memberships from
permissions to operate the Cloud platform, so each can be granted and revoked
independently. For example, a billing role could handle subscriptions and an operations
role could manage cells. The exact roles and permitted actions remain to be agreed.

Confirmed support policy: staff access to customer data requires your approval for
a limited period, with scoped permissions and an audit of privileged actions. An
exceptional emergency route must be explicitly authorised and audited; who can
authorise it and under which circumstances remain to be defined.

SSH access to your on-prem server is a possible additional support capability. If
offered, it requires your explicit permission for that server and a limited period.
Approving access to cloud data does not grant SSH access. The emergency route above
does not waive the requirement for your explicit approval of SSH access.

The proposed access grant records the approving customer, authorised support staff,
target, permitted actions, reason and expiry. You should be able to revoke it early.
For SSH, design expiry and revocation to end active sessions as well as prevent new
connections. Connection setup, operating-system permissions and audit detail remain
implementation decisions shared with Waitron's on-prem integration.

Sharing authentication code does not itself grant either customer or staff permissions.

Customers can optionally add a passkey after signing in and confirming their current
password. A passkey is a WebAuthn credential held by the customer's device or password
manager. It lets the customer sign in without entering an email address, but it does not
replace the account password or email recovery.

Cloud accepts only the exact configured portal origin and uses its hostname as the
WebAuthn relying-party ID. Registration requires a discoverable credential and user
verification. Each registration or sign-in challenge lasts five minutes and can be
completed once. These boundaries prevent a challenge created for another site, session
or account from becoming authority in Cloud.

Customers can remove their own passkeys after another current-password check. Password
reset ends existing sessions but keeps passkeys, because access to an email account alone
must not silently remove a possession factor. The account page lists active sessions with
their last-use and effective-expiry times, marks the current session and lets the customer
revoke an account-scoped session. The passkey list shows each key’s last-use time and the
password manager or device when Cloud recognises the identifier reported when you added it.
Older keys and keys with an unrecognised identifier are numbered by their position in the list.
An unnamed key in the first position appears as `Passkey 1` in English or
`Llave de acceso 1` in Spanish. You can keep using those keys.
These passive reads do not keep sessions alive, and uncertain revocation replies reconcile
from the refreshed list. The retention policy for ended sessions and consumed challenge
history remains follow-up work.

Confirmed reuse source: Waitron's identity module at tag `pre-sqlite-migration`,
pinned to commit `c9d80c59a30ab1ae7a4acc0a6999e6a342de924e`. Its
[package manifest](https://github.com/clintongormley/waitron/blob/c9d80c59a30ab1ae7a4acc0a6999e6a342de924e/packages/identity/package.json)
depends on Waitron's database, shared code and sync-enrolment packages. Its
[public interface](https://github.com/clintongormley/waitron/blob/c9d80c59a30ab1ae7a4acc0a6999e6a342de924e/packages/identity/src/index.ts)
includes invitations, management sessions, password recovery, passkeys and MFA.
Those are useful foundations to copy or extract with their behavioural tests. Cloud
organisations, memberships and cross-venue permissions need their own model. Choose
how shared security fixes reach both repositories before creating a permanent fork.

## Shared UI

Direction: reuse Waitron's existing UI foundation across Waitron and Waitron Cloud.
The inspected [UI package](https://github.com/clintongormley/waitron/blob/4ce2db502173d87d14d2e1aad5dc92b19be38363/packages/ui/package.json)
uses Lit, and its [exports](https://github.com/clintongormley/waitron/blob/4ce2db502173d87d14d2e1aad5dc92b19be38363/packages/ui/src/index.ts)
include colours and spacing, buttons, form controls, dialogs and tables, alongside
venue-specific floor-plan components. The package currently has a workspace dependency
on `@waitron/shared`; it is not yet a distributable cross-repository dependency.

Before building Cloud screens, define general-purpose entry points and a versioned
package consumed by both repositories, preserving the existing browser and accessibility
tests. Keep authentication, permissions, API clients and product workflows in their
own applications. Decide package ownership, build output and private distribution
when implementing that extraction; no shared package has been published by this decision.

## Cloud management storage

Confirmed choice: use PostgreSQL for Cloud accounts, organisations, venue and
installation records, permissions, subscriptions and durable operations. Several
Cloud processes need to update this shared information, so start with a database
server they can access through transactions. The first registration implementation
uses one management database. Waitron's venue databases remain SQLite, and backup
files and snapshots go to object storage; PostgreSQL holds their catalogue and job
records.

Keep running services independent of a management-database query on every request,
so a management outage does not immediately interrupt established remote access or
backups. Country partitioning, database availability and each cell's own state
storage remain deployment decisions. This choice does not settle where cross-country
account data may live or make the management database a shared store for all cell
traffic. The [registration plan](registration-implementation-plan.md) records the
initial implementation and identity source.

## First-connection confirmation

Confirmed first-pairing interaction: show a short matching code inside signed-in local
Waitron and ask the owner to confirm it in Cloud. Bind the exchange to the installation,
venue and selected organisation; expire it and limit guesses. Possession of an
installation key alone is not proof of local administrator authority. The local
adapter and complete browser journey remain to be implemented.

## Orchestration

Confirmed direction: use Kubernetes for Cloud orchestration when needed. Keep the
initial local development and registration implementation simple. Cluster provisioning,
provider-specific Kubernetes services and deployment manifests are deferred until
there is a concrete operational need. Kubernetes does not by itself define the cell
failure boundary; cluster sharing, country placement and database dependencies still
need to follow the isolation and residency decisions below.

## Country and mini-zone structure

Use a mini-zone, or **cell**, as the independently operated home of a bounded group
of customers. AWS uses the term [cell](https://docs.aws.amazon.com/wellarchitected/latest/reducing-scope-of-impact-with-cell-based-architecture/what-is-a-cell-based-architecture.html)
for this isolation pattern. Country placement, provider choice and cell assignment
are separate decisions.

Confirmed placement unit: each venue can be placed independently. Venues belonging
to one organisation may occupy different cells, while you manage them together in
the Cloud portal. Cell placement should not complicate the usual setup experience.

Confirmed gateway model: share a remote-access gateway within each cell for a limited
group of venues. It handles public HTTPS termination and staff TLS passthrough, with
separate tunnels and credentials for each venue. Gateway software, capacity and
the number of running instances remain implementation decisions.

Confirmed initial recovery policy: a short remote-access interruption is acceptable
while a failed cell is replaced. Set an explicit recovery-time target and test the
replacement procedure before making an availability promise. The acceptable duration
and recovery capacity are still open; this does not approve automatic promotion of
an on-prem primary into Cloud.

Backups must remain independent of the machines running the cell. Losing or replacing
a gateway must neither lose stored backups nor prevent recovery through the Cloud
portal. Design and test storage access and the recovery path with the gateway absent.

```mermaid
flowchart TB
    W[Waitron signup and customer portal] --> M[Account and service management]
    M --> P[Country and cell placement]
    P --> ES[Spain deployment]
    P --> C[Another supported country]
    ES --> A[Cell A: small customer group]
    ES --> B[Cell B: small customer group]
    A --> SA[Services, jobs and customer state]
    B --> SB[Services, jobs and customer state]
```

Each cell would carry its provider, region, allowed country, availability-zone layout,
capacity and software versions. Confirmed requirement: venues keep stable identities
and customer-facing addresses when their placement changes. The migration procedure
must move state and queued work, preserve access rules, and prove completion before
retiring the source.

An availability zone is an infrastructure location. A cell is our deployment and
failure boundary. We still need to choose whether a cell spans zones or runs in one
zone with recovery capacity elsewhere. Merely placing different customers in different
zones does not define how an affected customer's service recovers.

The intended isolation needs to cover application state, queues, resource limits,
credentials and rollout operations. A mutable database, gateway or analytics cluster
shared across cells could widen a failure beyond one cell. Record every shared dependency and
decide its acceptable scope instead of claiming that cells isolate all failures.

Keep account management separate from traffic handling. The management layer handles
signup, subscriptions, provisioning and movement. Confirmed requirement: a portal
outage must not immediately interrupt established remote connections or backups.
Running services need enough local configuration and authority to continue; credential
expiry, authentication and revocation during a management outage need service-specific
enforcement. The [installation lifecycle](superpowers/specs/2026-09-24-installation-lifecycle-design.md)
now defines and implements one-hour control leases and revocation. Gateway and storage
authority are the next adapter work; control leases do not authorise those services.
On-prem trading must retain its existing independence from cloud add-ons. A venue
whose primary is hosted in the cloud has a different availability dependency.

Residency covers more than the primary database: replicas, snapshots, archives,
analytics, logs, keys and notification contents all need a placement policy. Decide
where account and billing data live and how international group reporting works.
Failover and migration must honour that policy. A country without an acceptable
provider location needs an explicit product decision.

## Platform capabilities behind those services

These responsibilities need owners and interfaces. The table is not a requirement
to deploy a separate process for every row. Start with clear modules and deploy
service groups independently where their workload or failure boundary warrants it.

| Capability | Responsibility |
| --- | --- |
| Accounts and access | People, organisations, legal businesses, venue membership, invitations and recovery; Cloud staff logins, platform permissions and scoped support access. |
| Commercial lifecycle | Service catalogue, subscriptions, billing, trials, usage limits, cancellation and the record of which services a customer may use. |
| Venue and node registry | Prove which account owns a venue and which machines act for it; enrol, replace, revoke and rotate credentials. |
| Placement and provisioning | Create resources, allocate cells, track capacity and finish or undo interrupted operations without creating duplicates. |
| Work execution | Durable background jobs, retries, schedules and progress for backups, restores, messages, reports and upgrades. |
| Connectivity | Names, certificates, routing, tunnels, customer isolation and bot/abuse protection before traffic reaches on-prem servers. |
| Data lifecycle | Retention, restoration, export, deletion, encryption and audit of privileged access. |
| Monitoring and usage metering | Service checks, performance, customer consumption, limits and cost attribution by venue, service and cell. |
| Operations | Health, customer-visible incidents, resource and spend limits, release waves, pause controls and recovery procedures. |
| Waitron integration | Versioned APIs, signup and status screens, local credentials, configuration delivery and compatibility across installed versions. |

Cloud infrastructure, cloud application services and customer Waitron installations
are three upgrade targets. Each needs staged rollout and recovery rules. A release
that changes stored data may require more than restarting the previous image.

## Monitoring, usage and operating controls

Service health monitoring and customer usage metering are explicit requirements.
As an operator, you need to know whether services work, which customers are affected,
how much they consume and what it costs to serve them.

- **Service health.** Check real operations such as a lookup, a booking or backup
  retrieval. Track response times, errors, queued work, backup freshness and capacity.
  Some checks and alert delivery must run outside the cell being checked so a failed
  cell can still be reported. Define customer-visible status and operator alerts.
- **Customer usage.** Count lookups and API calls, reports, stored and transferred
  bytes, messages and compute consumption where relevant. Attribute usage to the
  account, venue, service and time period, with cell and provider for cost analysis.
  Give customers a view of their allowance and consumption. Decide which units, if
  any, determine charges; collecting a metric does not set a pricing policy.
- **Operating controls.** Define rate limits, subscription allowances, capacity
  thresholds and spend alerts. Decide how to handle sustained excess, sudden traffic
  spikes and a customer consuming enough resources to affect others. Health signals
  should help operators pause a rollout or plan a cell move.

For any billable unit, specify how retries, failed requests, cached results and batch
requests count. Use durable usage records that can be reconciled after delayed or
duplicate delivery. Cells need a defined policy for recording usage and applying
limits during a central metering outage. Include telemetry and usage records in the
country, retention and access policies.

## Deployment on AWS and Google Cloud

Start with one deployment in Spain on AWS for the initial remote-access and backup
services. Google Cloud remains a future deployment target; define the evidence needed
to support it before claiming compatibility. The first deployment does not settle
cross-provider failover or the eventual cell and availability-zone layout.

AWS documents Europe (Spain) as `eu-south-2`, with three stable Availability Zone
IDs. Google documents Madrid as `europe-southwest1`, with three zones. These facts
identify candidates only. Follow the [launch evidence gate](launch-evidence.md) before
describing either provider as deployed or supported.

Describe the capability in product code and put provider SDKs and resource identifiers
behind a small integration layer. Provisioning will still need provider-specific
implementations. Initial interpretation: a cell can run on either provider. Active
operation or automatic failover across providers is a separate, unresolved requirement.

| Capability | AWS candidate | Google Cloud deployment candidate |
| --- | --- | --- |
| Object storage | S3 | Cloud Storage |
| Compute | EC2, with the workload packaging still to choose | Compute Engine, with the same workload packaging goal |
| Administrative email | Amazon SES in Stockholm by default or Paris, both owner-accepted; local feedback code/tests authorised, account/provider qualification required | An approved email provider through the same email interface |
| Mobile notifications | SNS with the selected mobile delivery service | FCM or another delivery service appropriate to the client |
| Jobs, secrets and monitoring | Choose services against required behaviour | Choose services against the same required behaviour |

These are candidates, not interchangeable API promises. Litestream documents
[Google Cloud Storage replication and restore](https://litestream.io/guides/gcs/),
which supports investigating both storage providers. It does not verify Waitron's
promotion protocol: conditional writes, credentials, retention and restoration still
need experiments against each supported store. The inherited prototype used MinIO.

Google documents [Compute Engine instances](https://docs.cloud.google.com/compute/docs/instances)
and [external email delivery options](https://docs.cloud.google.com/compute/docs/tutorials/sending-mail).
[SNS mobile push](https://docs.aws.amazon.com/sns/latest/dg/sns-mobile-application-as-subscriber.html)
uses delivery services such as APNs and FCM; [FCM](https://firebase.google.com/docs/cloud-messaging)
also supports web clients. First decide whether notifications mean native apps,
browser push, SMS or several of these.

Provider service coverage must be checked country by country. For example, the
[SES endpoint list](https://docs.aws.amazon.com/general/latest/gr/ses.html) checked on
2026-09-27 does not list Spain. The owner selected SES as an email-processing
exception and approved the [feedback design](superpowers/specs/2026-11-01-ses-feedback-design.md)
on 2026-11-01. The [production email adapter](production-email-implementation.md)
uses authenticated TLS SMTP independently of compute. Follow the
[implementation plan](superpowers/plans/2026-11-02-ses-feedback-implementation.md)
under D565's local code/test authority. Stockholm (`eu-north-1`) is the configured
default, with Paris (`eu-west-3`) also accepted. The [offline qualification guide](ses-feedback-qualification.md)
keeps live provider work separate. Acumbamail is no longer a candidate. SES
account, supplier, retention, tracking and live qualification remain open; the
region choice does not locate recipients' mail systems or transit. No deployment
or legal qualification follows from these documentation decisions.

## Signup from Waitron

Agreed journey for connecting your first venue:

1. As a venue administrator, open Cloud services in the venue's Waitron dashboard.
2. Create a Cloud login or sign into an existing one.
3. If you are a new customer, enter the venue and legal details in Waitron.
   Cloud files the venue using those details and creates your first group if needed.
4. Obtain approval from someone permitted to add venues to the Cloud organisation
   and from an administrator of the local Waitron installation. Cloud verifies both
   approvals before linking the venue.
5. Choose services and follow setup progress inside Waitron.

The usual case is one owner who has both permissions. Present connecting the venue
as one action while verifying both permissions underneath. Confirmed linking policy
also allows different people to approve their respective sides. The detailed flow
for separate approvers can wait until needed; it is not a requirement to make the
initial signup more elaborate.

Confirmed connection flow: the signed-in local administrator starts a short-lived
request tied to the installation, signs into Cloud and confirms the organisation
and venue. The server retrieves approval outbound and completes the same request,
with safe retries after lost replies. Show remote-access and backup setup separately.
The [integration contract](waitron-integration-contract.md#agreed-connection-journey)
and [registration plan](registration-implementation-plan.md) define the build scope.

The separate Cloud portal lets you manage services and recovery when your on-prem
server is unavailable. Its login and account recovery must work independently of
that server. Owner-approved continuous and verified-snapshot recovery are implemented
locally. Production provider access, final-write handover and activation remain open.

The proposed service lifecycle shows the country, terms and price before subscribing.
Cloud provisions resources, reports progress and issues the box credentials scoped
to its services. You can manage, cancel or change services and export data through
a clear lifecycle.

Payment success, account creation and resource provisioning can finish at different
times. Model those states explicitly so retrying signup cannot charge twice or leave
an unusable subscription. The signed matching-code protocol now proves Cloud and local
authority, binds the venue to one organisation and reconciles existing links. Checkout,
subscription state and provider provisioning remain implementation work.

## Questions for the next discussion

- Which data may an organisation's shared identity and cross-country reporting layer
  hold when its legal businesses operate in several countries?
- Which permissions do Cloud staff need, who may approve support access for a
  customer, and who may authorise exceptional emergency access? If SSH support is
  offered, how are server permissions, session termination and audit enforced?
- How many venues should a cell hold, and what determines their initial placement
  and movement? Venue placement is independent of organisation membership.
- What availability promise does each service make? How much recent data can recovery
  lose, how long may it take, and who authorises promotion?
- Which exact AWS service configurations, access paths and contracts will implement the
  initial `eu-south-2` deployment, and do they meet the adopted residency policy? The
  [launch evidence boundary](launch-evidence.md) defines what a future Google Cloud
  deployment must prove before it is called supported.
- Are services purchased individually, in bundles, or both? What happens to retained
  data and access after cancellation or failed payment?
- What tests and costs validate the inherited proposal of hourly stream snapshots
  with 30-day retention, and what verification must a new retained snapshot pass
  before replacing the protected last verified copy? Daily
  snapshots for 30 days and monthly snapshots for 12 months are the starting policy;
  selected snapshots can have longer paid retention, with terms and prices still open.
- How are independently deployed service groups arranged inside cells, and which
  shared dependencies are acceptable?
- How should the shared gateway's public HTTPS and staff passthrough paths be
  implemented and sized? What recovery-time target and replacement procedure can be
  demonstrated? The agreed split replaces the all-traffic TLS choices in the
  [shared gateway handoff](reference/2026-09-21-cloud-ingress-wireguard-gateway-design.md)
  and [earlier decision](reference/2026-09-05-relay-decision.md); gateways are now agreed
  to be shared within each cell. Qualify `.local` trust on fresh offline devices;
  if you select a registered-name LAN override, qualify its router setup and recovery too.

Use the [backlog](backlog.md) to track these decisions and the implementation slices
for the initial remote access and backup services.

## Local remote-access implementation

The [local remote-access proof](local-remote-access.md) now exercises two real Waitron
servers behind one replaceable WireGuard/HAProxy cell. It implements the agreed staff
TLS passthrough and public challenge boundary, venue-owned certificate keys, ACME
renewal, LAN DNS override, route isolation and expiry/revocation. Operator commands
provision placements and export signed configuration. Customer setup, public deployment
and managed backup/replacement integration remain separate milestones.
