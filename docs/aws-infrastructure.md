# Check AWS infrastructure locally

An infrastructure test can contact a provider even when you intended only to inspect a
plan. Cloud's first check refuses unsafe source files before an infrastructure command
can start. It parses HCL, OpenTofu's configuration language, inside a container with no
network connection and no host credentials or home-directory mount.

Prepare the tools once, then run the canary and source-policy checks:

The 23 October upgrade selects the current stable [OpenTofu release](https://github.com/opentofu/opentofu/releases/tag/v1.13.2)
and [AWS provider release](https://github.com/hashicorp/terraform-provider-aws/releases/tag/v6.70.0).
All four Linux archives were checked against the official checksum files. The
root lockfiles were regenerated from `prepare.py`’s executable-only mirror of those
same official provider archives, with checksums for both Linux architectures and
macOS arm64. Use that exact prepared layout when regenerating them. Full-archive
hashes include a licence file absent from the prepared directory; the default
OpenTofu registry also returned different package hashes. Check that initialization
accepts the prepared directory without rewriting a committed lock.
Native macOS checks require macOS 13 or later and supply interim feedback only;
qualify the pinned Docker workflow before finishing the infrastructure branch.

```sh
node deploy/aws/check.mjs --prepare-tools
pnpm --dir deploy/aws install --ignore-workspace --frozen-lockfile
node deploy/aws/check.mjs --suite canary
node --test --test-concurrency=1 deploy/aws/*.test.mjs
```

Preparation downloads software from PyPI and the official OpenTofu and HashiCorp release
sites. The base image is fixed by its digest, an identifier for its exact contents.
The parser and both dependencies have fixed versions and verified download hashes.
OpenTofu 1.13.2 and AWS provider 6.70.0 use the archive checksums recorded in
`deploy/aws/tools-pins.json`. Preparation selects Linux ARM64 or AMD64 to match your
Docker engine and refuses other architectures. It submits only the six named software
build files to Docker, so ambient files cannot enter the build context.

On success, the command prints:

```text
Prepared software image waitron-cloud-aws-tools:1.13.2-aws6.70.0
```

The image contains an offline provider mirror, a local directory from which OpenTofu can
install the pinned provider without contacting a registry. Its configuration includes no
direct provider download method. Initializing from this mirror reports the provider as
unauthenticated: preparation checks the pinned archive checksum, but does not retrieve a
registry signature during initialization. Each root is a separate OpenTofu configuration
entry point. The account root's committed lockfile contains checksums for both
supported architectures. Add and qualify the same protection as you introduce each later
root. Test execution uses only the existing local image and refuses an implicit image
download.

OpenTofu and provider downloads require HTTPS and official distribution hosts, including redirects.
They ignore your proxy settings, check a three-minute deadline before each read, and
limit each network operation to 15 seconds. Archives are limited to 256 MiB; the selected
executable must be a single regular entry of at most 1 GiB. A checksum mismatch refuses
installation. Failed downloads remove their partial files, and preparation removes its
disposable build context after success or failure. The Docker build command has a
seven-minute limit. These limits bound software preparation; they do not set service
or infrastructure timeouts.

The source checker requires every test run, including a setup run, to say
`command = plan`. Every AWS provider and alias must select a mock, a substitute that
avoids provider requests. A test's explicit provider map can select another mocked
alias. Provisioners, external providers, real test-provider blocks, dynamic provider
bindings, alternate configuration formats, override files, variable files and symlinks
are refused. Comments, strings and heredocs are parsed as syntax, so a quoted example of
an apply command does not masquerade as an executable command.

Keep source nesting shallow enough to read. Extremely deep input can reach Python's
own recursion limit; its exact boundary and exception name depend on the runtime and
parser call structure. They are not a supported input contract.

Local modules must resolve to directories inside the inspected copy. Each child needs an
explicit provider map, including every alias it uses. The checker follows those maps
through nested modules to the test's mocks. Missing bindings, undeclared aliases and
module cycles are refused. A test run can select a different local module under the same
rules.

Only infrastructure source files enter a disposable copy. The checker excludes `.aws`, `.terraform`,
Git metadata and dependencies. The container sees that copy read-only, drops operating
system capabilities and has limited memory, CPU, process count and temporary storage.
After a timeout, cleanup checks the unique ownership label and removes only the recorded
container ID. A failed ownership check refuses cleanup and reports the problem.

The source-checking API also accepts `{ trackedOnly: true }` for your repository's
`deploy/aws` directory. This copies source files listed in Git's index, the list of
files staged for a commit, using their current working contents. Stage a new source
file before checking it; stage a deletion to remove it from the copy. Untracked and
ignored files cannot change the candidate. Conflicted files, unsupported indexed paths,
symlinks and files larger than 1 MiB are refused before a container starts. A staged
alternative input, such as a variable file, remains visible so the parser can refuse it.
The suite runner uses this boundary too. It inspects one source copy, then executes that
same copy using the exact local image identifier it checked. Later checkout edits cannot
change the files between inspection and execution. A staged provider lockfile is retained;
its provider source, version, constraints and checksum syntax must match the supported
AWS lockfile shape. Software preparation separately verifies the pinned archive bytes.

The canary checks a mocked Madrid region without declaring resources. A successful run
ends with `Success! 1 passed, 0 failed.` Each suite initializes with `-backend=false`
and `-input=false`, validates its configuration, then runs its named test file. Work happens
in a fresh temporary filesystem inside the container. OpenTofu receives a closed set of
environment settings, including the mirror configuration and empty AWS configuration and
credential paths, so ambient command flags cannot change initialization. A failed command
stops the suite. Each command has a 90-second deadline; each suite container has a
five-minute deadline and limits of 4 GiB RAM, two CPUs, 128 processes and 512 MiB of
temporary storage. The matching `--memory-swap=4g` limit disables swap on hosts that support swap
limits; see
Docker's [memory and swap rules](https://docs.docker.com/engine/containers/resource_constraints/#--memory-swap-details).
The source inspector has its separate smaller limits.

The integration suite runs the global root and country root in separate containers.
Both consume the same inspected source copy and the complete fixed filter list.
Each root keeps the five-minute container deadline, and a failure prevents any later
root from starting. You receive the combined output only after both roots pass.

CI assigns guard files to eight fixed groups so expensive root checks do not wait for
unrelated modules. The guard tests execute the real mocked plans, so CI runs each
required check without a separate repeat of the complete suite set. The two full-root
guards retain both binding refusals and composition assertions. The groups cover every
test file exactly once; a new test file needs a workflow allocation and a matching expected row in
`deploy/aws/integration.test.mjs`. Formatting runs
after the eighth group's guards. Each job keeps its 30-minute limit, prepares its
offline tools and saves its own diagnostic artifact, including after a failure.
The target remains about four minutes per job for quick feedback.

The runner also restricts each child to at most two CPU cores, because a CPU
quota alone leaves the host's larger core count visible to runtime worker pools.
Suites with more than six independent plan cases run in groups of at most six,
each in a fresh OpenTofu process. Expected-refusal plans can retain provider
processes until OpenTofu exits. The suite keeps a 4 GiB RAM limit; grouping
releases those providers between batches while preserving the process limit.
Every group keeps the original shared mocks and
variables, must report every selected case passing, and stops the suite on a
failure or incomplete count. The runner restores the original temporary test
file and prints a clearly labelled aggregate only after all groups pass. Keep
cases independent; a reference to a run in a different group cannot carry state
between processes.

You can select only `canary`, `accounts`, `state`, `network`, `cell`, `database`, `storage`,
`custody`, `observability`, `ingress`, `dns` or `integration`. The additional
`integration-global` and `integration-country` names each run all five fixed filters
for their own root, using the same inspection and container limits. Each name selects
fixed module and root paths; the CLI accepts no custom command or directory. `--all`
runs the twelve original suites in order, without repeating the two root aliases,
and stops on a missing file or failed plan. A passing run checks the mocked
configuration; live provider qualification remains separate.
Missing local tools produce
the `--prepare-tools` setup instruction without downloading anything.

The separate dependency install supplies Ajv for contract validation and YAML for
workflow checks. It leaves the application workspace dependencies unchanged. Their
versions and dependency checksums are pinned in `deploy/aws/pnpm-lock.yaml`.

## Check changed infrastructure revisions

A passing local plan covers one checkout. The
[AWS infrastructure workflow](../.github/workflows/aws-infrastructure.yml) checks the
exact pull-request head and main pushes when `deploy/aws/**`, its own workflow,
`scripts/ci-setup-pnpm.mjs`, `scripts/ci-pnpm-bootstrap-lock.json`,
`scripts/ci-pnpm-diagnostics.cjs` or root `package.json` changes. Its isolated
install ignores the application workspace. Other changes do not start this
workflow; the nightly full run still checks every AWS cell.
An updated pull request cancels its older check; each main push keeps its own result.
Every job has repository read permission and retains no checkout credential. It receives
no AWS secret or identity-token permission.

Each job prepares the pinned software image and installs the separate locked dependencies.
Eight jobs run the fixed guard groups, including their real mocked plans. The eighth
also checks formatting in an offline, read-only container after its guards pass. Each job keeps a 30-minute limit
alongside the runner's existing per-command limits. It retains command output, assertion
counts and failure diagnostics for 14 days in an artifact named for the checked commit,
attempt and matrix cell, the job's unique label.
Logging preserves a failed command's exit status, so later commands cannot mask it.

When Docker is unavailable, you can still check the workflow wiring:

```sh
pnpm --dir deploy/aws install --ignore-workspace --frozen-lockfile
node --test deploy/aws/integration.test.mjs
```

These tests parse the workflow and execute its shell with controlled substitutes at
the Node, pnpm and Docker process boundaries. They exercise each stage's failure and
check retained output without starting Docker. The mocked OpenTofu plans, real image
preparation and hosted workflow still need their own successful execution before you
can treat a revision as qualified. Root composition and the complete runtime handoff
remain unfinished.

## Pass infrastructure references to the runtime

The runtime needs resource addresses and permission references without receiving passwords
or cluster credentials. The [infrastructure_v1 schema](../deploy/aws/contracts/infrastructure-v1.schema.json)
defines that handoff. Run `node --test deploy/aws/contracts.test.mjs` to validate independent
global and Spain fixtures and exercise refusals for unknown fields, missing references,
unknown roles and a running recovery region. These are contract checks, not resource outputs;
the resource modules and composed roots remain unfinished.

Every fixed object rejects extra fields. Reference maps accept named string references;
they reject embedded objects, such as a password object in a database secret reference.
A string alone cannot prove where a secret is held. Keep secret values outside the
handoff and supply only their references. The schema fixes the current region pairs to
Frankfurt/Ireland for global and Madrid/Paris for Spain. Global has no venue stream or
snapshot bucket. Recovery always has `runtime_enabled: false`; a valid handoff grants
no permission to activate a writer.

The [P1 role contract](../deploy/aws/contracts/p1-roles-v1.json) records the eight agreed
logical roles, matching service accounts, namespaces and ingress ports. P1 owns image
digests and runtime deployment; OpenTofu consumes no image reference. Its
[country-cell plan](superpowers/plans/2026-10-22-cloud-country-cell.md) maps migrations,
mail, usage, probes and operations to `registration-worker`, and manifest publication
to `remote-reconciler`. Translation stays disabled behind its separate production gate.
The global namespace is reserved for D112-S’s planned small worldwide admin console;
its separate implementation must shrink P2’s existing global customer runtime. Agreement
on these names and ports does not qualify AWS permissions, ingress or secret delivery.

The remaining resource suites follow the
[implementation plan](superpowers/plans/2026-10-22-cloud-aws-layer.md).
Passing source-policy tests does not qualify AWS permissions, deployed infrastructure,
recovery or continuity. You still need separate approval before accessing AWS, creating
accounts or resources, spending money or applying infrastructure.

## Describe member accounts without replacing the Organization

Global and Spain need separate member accounts. You supply the existing Organization ID,
the parent organizational unit, and maps of existing references and proposed new members.
The account module describes only new member accounts; existing references stay outside
its creation loop. It declares no Organization or organization-wide policy resource.

Run the account checks locally:

```sh
node deploy/aws/check.mjs --suite accounts
node --test deploy/aws/accounts.test.mjs
```

All provider reads and proposed creations in this suite are mocked. The module checks
the supplied Organization against its provider's Organization, confirms existing members
belong to it, and refuses the management account, shared workload accounts, overlapping
existing/new scopes and names other than `global` or `es`. The administration root binds
the module only to `aws.organization`. Its protected `member_ids` output stays outside
the runtime handoff.

Contact addresses are sensitive inputs indexed by member name. Resource addresses come
from the separate, non-sensitive new-member map, so an email address never becomes a
resource address. Sensitivity hides values in normal output; future live state would
still need the separate protected state custody. Examples use synthetic account IDs and
contacts under `.invalid`; future real inputs stay outside Git.

Managed accounts explicitly prevent destruction and disable closing on deletion.
Removing an existing-member reference does not remove that account from AWS. Removing
or retiring an account from the Organization is destructive even if the account remains
open, and needs a separately authorized operation. These checks perform no import,
account creation, removal or retirement.

The account root installs from its committed lockfile on Linux ARM64 and AMD64 without
changing it. The checksums cover the mirror's executable packages, built from the
checksum-verified release archives. The archive checksums are retained too. Local
qualification runs initialization with the lockfile read-only, validation and all account
plans on both architectures; AMD64 runs under emulation. Removing either executable
checksum refuses installation on its matching architecture.

The standalone module tests generate disposable locks for the current architecture.
Their incomplete-lock warning does not apply to the account root. Run the root lock
regression check with:

```sh
node --test deploy/aws/locks.test.mjs
```

That check runs the real account suite and refuses a root initialization that changes
the committed lock. State custody, live permissions and parent-unit ownership remain
unqualified. An offline plan passing on both architectures does not prove live AWS access.


## Keep infrastructure state separate from workloads

Infrastructure state records resource ownership and can contain sensitive provider
attributes. Each of administration, global and Spain has its own versioned S3 bucket
and KMS encryption key. Organization administration stays in the existing administration
account. Global and Spain use their own member accounts and home regions.

Run the declarations through mocked plans and the lifecycle/backend checks:

```sh
node deploy/aws/check.mjs --suite state
node --test deploy/aws/state.test.mjs
```

The module takes a scope, home region, expected account, exact deployment-role references
indexed by root, and a separate recovery-role reference. It checks the mocked provider's
account and region. The root exposes only `custody = {bucket_name, kms_key_ref, region}`.
It creates no role or trust policy; you must supply and separately qualify those identities.
The root-role map keeps each deployment's state and lock permissions separate.

| Custody scope | Home region | Permitted roots |
| --- | --- | --- |
| `administration` | Frankfurt | `accounts`, `state` |
| `global` | Frankfurt | `global`, `state`, `delegation` |
| `es` | Madrid | `country`, `state`, `delegation` |

Each supplied root needs a distinct role in that scope's account. Its state key is
`<scope>/<root>/terraform.tfstate`; its lock adds `.tflock`. Deployment roles can read
and write their exact state and create or remove their exact lock. Explicit denials
cover sibling objects, wider listing, foreign principals and state deletion, including
historical versions. The recovery role can list and read retained versions; recovery
writes use the matching deployment role through a separately reviewed access procedure.
There is no expiry rule for state versions.

The bucket blocks public access and unencrypted transport. Writes must name the exact
KMS key. S3 Bucket Keys are disabled because key permissions use the individual object's
encryption context, the object address attached to a key operation. Deployment key use
is restricted to that root's state and lock through its home region's S3 service. KMS
rotation is enabled. Both bucket and key prevent destruction through OpenTofu, and the
bucket disables forced deletion. These are declared protections; AWS administrators
can change policies outside OpenTofu, and mocked plans do not prove live enforcement.

### Bootstrap and recovery need separate authorization

A backend cannot create the bucket that already needs to hold its state. This build
performs no bootstrap, migration, import or state upload. The state root has an empty
partial S3 backend; every local check initializes with `-backend=false` and uses only
mocked providers. Its committed provider lock follows the account root's three-platform
checksums.

After separate live authorization, use this sequence as an operator checklist:

1. Verify the account inventory, home regions, exact role identities and their trust
   policies. Qualify the recovery role's ability to administer the key and recover
   retained state without relying on the running workload or the state bucket itself.
2. Prepare a private external directory on encrypted storage for bootstrap state and
   its backups. Keep all state, plans, contacts and backend settings outside Git.
   Secure its recovery key and access procedure independently of the new KMS key.
3. Under the separately authorized bootstrap identity, create each scope's custody
   using protected local state. Review the plan for replacement or deletion before
   any operation. Retain the encrypted local copy until recovery is verified.
4. Prepare each root's external backend settings with its own bucket, region, exact
   key and KMS ARN, `encrypt = true`, `use_lockfile = true`, and an account allowlist.
   Select only the default workspace. Extra workspace paths are outside these grants.
   Use the [OpenTofu S3 backend reference](https://opentofu.org/docs/language/settings/backends/s3/)
   when qualifying that configuration. Credentials belong in the approved short-lived
   identity mechanism, never in backend files or command arguments.
5. Review and explicitly migrate the local state to that root's S3 key. Migration is
   an authorized operator operation, never an automatic upload during initialization.
   Verify version retention, exact-key encryption, concurrent lock refusal, lock release
   and recovery through the separately retained procedure before retiring local copies.

Before migrating a root, qualify its first initialization at a new, absent state
key with the actual deployment role and exact conditional list policy. S3 can
return a different missing-object response depending on list permission
([HeadObject permissions](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html)).
An offline pinned-backend probe stops on a synthetic 403 and succeeds on 404;
the real conditional-policy response remains unverified. Also qualify key creation
under the separate bootstrap identity and later state-root refresh under the
intended deployment identity. These checks require the separately authorised
real-bucket qualification; no list or key grant is broadened by the local proof.

If custody already exists, review imports and state moves against the existing resource
IDs and addresses. Confirm there is exactly one authoritative state before moving it.
Never replace a bucket or key to make the plan fit, never upload an arbitrary local
state automatically, and never remove a lock without proving its writer stopped.
Keep historical KMS keys available while any retained state depends on them.

The offline checks do not qualify role assumption, bucket-policy enforcement, backend
migration, lock contention or recovery. Those remain named prerequisites for a later,
separately authorized live rehearsal.

## Keep each zone's outgoing path independent

A single outgoing gateway would couple otherwise separate availability zones, AWS's
independent data-centre boundaries. The network module gives each of three zones its
own NAT gateway, which lets private machines make outgoing internet connections,
and its own public IP and private route table. Each cell's subnet uses the NAT in its
own zone. Database subnets use separate route tables without an internet default.
Private route tables also use a regional S3 gateway endpoint for storage traffic.

Supply zone IDs, such as the synthetic test values `eus2-az1` through `eus2-az3`,
rather than account-dependent zone letters. The module checks them against available
standard zones in the provider region. Its scope is `global` in Frankfurt or `es` in
Madrid; provider and requested regions must match. Maps use zone IDs as keys, and
sorting those IDs keeps subnet assignments stable when you reorder the input list.

You can verify these declarations without contacting AWS:

```sh
node deploy/aws/check.mjs --suite network
node --test deploy/aws/network.test.mjs
```

The defaults keep global and Spain separate: `10.40.0.0/16` and `10.50.0.0/16`.
Each VPC, a private regional network, reserves its first two `/22` blocks for public
and database tiers. Each tier has three `/24` subnets. Cells start at the second `/20`
block, with three `/22` subnets each. Omit a cell's `subnet_cidr` to assign successive
blocks by sorted cell name, or supply it explicitly to keep an existing assignment
stable as you add names. Adding an earlier sorted name can change omitted assignments;
review those planned replacements before any later authorised operation. Explicit
ranges must be aligned IPv4 `/20` blocks inside the VPC, outside the reserved tiers
and disjoint from other cells. The `/16` carving has fifteen cell address slots; it
does not set a venue capacity or release-wave limit.

Shared mock-provider values can hide substitutions between resource instances.
The extra graph check evaluates the module's actual routing expressions with distinct
symbolic resource IDs, so a route accidentally using another zone cannot hide behind
identical mock values. It removes each zone from consideration and checks every
surviving cell path. This checks declared relationships, not packet delivery or a
network failure drill. Live reachability, NAT quotas, region availability and behaviour
during a zone outage still need separate qualification after live work is authorised.

## Keep a cell's machines and administration private

A cell must keep running when one zone loses a machine. The cell module declares
one EKS cluster, AWS's managed Kubernetes service, with three managed machine groups.
Each group has exactly one private subnet and one on-demand `t3.medium` machine.
Its minimum, desired and maximum counts all remain one, so a three-zone subnet list
cannot place every machine in the same zone. Increasing capacity needs a deliberate
configuration change and the later placement and growth rehearsals in P1 and P4.

Pass the network module's VPC and the cell's map of private subnet IDs, keyed by zone
ID. Use a stable name such as `es-01` or `global-01` and supply `kubernetes_version`
explicitly. The test fixture uses `1.34`; it does not establish that AWS offers that
version or machine type in the chosen region. You can check the declarations locally:

```sh
node deploy/aws/check.mjs --suite cell
```

The machine template requires encrypted 20 GiB gp3 root disks, no public IP or SSH
key, and IMDSv2, AWS's token-based machine metadata protocol. Its one-hop response
limit prevents ordinary containers from fetching the machine's credentials through
metadata. Within a cell, machines can use TCP ports 23–65535, UDP ports 53–65535 and
ICMP, which carries network error and path-discovery messages. These ranges keep
SSH port 22 closed while allowing service and DNS traffic. The control plane can
reach their HTTPS and management ports. The additional security groups allow no public
incoming connection. Outgoing node traffic uses the network's private routes.
Runtime firewall rules, public service ingress and workload isolation still need
their separate integration rehearsals.

The Kubernetes API has a private endpoint only. Name at least one exact operator
role in the cell's AWS account; only those named roles receive explicit cluster
administration through EKS access entries. The identity that creates the cluster
gets no implicit administration grant. The Spain country root enables a private
Systems Manager session for `es-01` through its existing workers. The session
document fixes the destination to the cluster's HTTPS endpoint on port 443. Use
an existing EKS operator role and keep the cluster's certificate checks enabled.
See [the Spain rehearsal operator instructions](superpowers/plans/2026-11-30-d667-spain-layout-build.md#connect-to-the-private-spain-api)
to open the session and pause or resume worker replacement. Live access and
recovery still need the booked rehearsal.

The control plane and machines use separate service roles. Their managed policies
provide cluster operation, node registration, private registry pulls and the IPv4
network plugin. The `es-01` workers also register with Systems Manager. The
[managed worker policy](https://docs.aws.amazon.com/aws-managed-policy/latest/reference/AmazonSSMManagedInstanceCore.html)
grants Parameter Store read actions on every parameter in the account. Privileged workloads
sharing the machine's network can use the machine role despite the metadata hop
limit. Other account roles' Systems Manager permissions apply independently to
the registered workers. Dedicated workload permissions and the cluster's OIDC
identity, which lets Kubernetes service accounts obtain narrowly scoped roles,
belong to Task 8. Control-plane API, audit, authentication, controller and scheduler
logs are enabled; Task 9 owns retention and delivery.

These mocked plans check declarations and input refusals. They do not prove machine
placement, private API access, metadata enforcement, operator permissions or continuity
during a zone failure. P1's local cluster rehearsal and a separately authorised live
provider rehearsal must qualify those behaviours. Task 12 must keep cell creation
dependent on the complete network, including its routes and associations.

## Keep management data separate and recoverable

Losing a data centre must not leave the global layer or Spain with only one
database machine. The database module describes one private PostgreSQL instance
with a standby in another availability zone, AWS's Multi-AZ instance deployment.
Global uses `cloud_global`; Spain uses `cloud_es`. Each account has its own
database, private subnet group and encryption keys. Cells share only their scope's
database. You can check the declarations without contacting AWS:

```sh
node deploy/aws/check.mjs --suite database
```

Pass the scope's VPC, three database subnets keyed by zone ID, and its service
security group. The database firewall admits only that service group on TCP port
5432. The PostgreSQL parameter group requires TLS, which encrypts connections.
Supply an explicit engine version, matching parameter family and instance class.
The fixture uses PostgreSQL `17.6`, `postgres17` and `db.t3.small`; these are
configuration examples, not a claim that AWS offers them in either region.
Storage uses encrypted gp3 disks, starts at 20 GiB and may grow to at most 100 GiB.

RDS creates and manages the administrator password in Secrets Manager using the
primary encryption key. OpenTofu publishes the secret's reference, never its
value. This module creates no application users, tables or migrations. Country
application deployment still needs restricted users and runtime credentials;
P1 must connect applications with those users rather than the administrator
secret. D112-S's console plan owns the separate admin-only global reduction.

Primary and destination automated backups retain seven days by default. Spain
copies snapshots and transaction logs to Paris; global copies them from Frankfurt
to Ireland. The destination provider must use the same account and its own
regional key. The destination contains backups only, with no running database or
cluster. AWS documents this mechanism for [Multi-AZ instances and these regional
pairs](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ReplicateBackups.html).
The local checks establish configuration bindings; restore success, backup lag,
key access and engine availability still need a separately authorised rehearsal.

Deletion protection, a required final snapshot, retained automated backups and
OpenTofu lifecycle guards protect the declared database and cold-copy resources
from ordinary destructive changes. Before a later authorised retirement, inventory
existing final snapshot names and verify retained copies and keys. Reusing the
same final snapshot name can prevent deletion; removing a resource's configuration
also removes its lifecycle guard. No retirement or restore runs here.

A Multi-AZ failover can interrupt existing connections. P1 must rehearse
reconnection and transaction retries; these mocked plans make no promise of zero
interruption. P7 owns the separately authorised regional recovery procedure and
new credentials for a restored database. An administrator-secret reference in the
primary region alone does not establish regional recovery access.

## Keep venue storage encrypted and its retained versions recoverable

Spain has separate stream and snapshot buckets in Spain, with matching cold-copy
buckets in Paris. Only snapshots have a replication rule. Global has no venue storage; its root must omit this module.
Check the declarations locally:

```sh
node deploy/aws/check.mjs --suite storage
```

Supply the Spain/Paris region pair, one storage key reference per region and the
country account's `waitron-es-storage-replication` role reference. The module
refuses other regions, foreign accounts, wildcard references and prefixes other
than the adapters' existing `streams/` and `snapshots/`. Bucket names include the
country account and region. The handoff returns those names and key references.

Streams retain customer-provided server-side encryption, called SSE-C. Both
stream buckets explicitly unblock it through `blocked_encryption_types = ["NONE"]`,
as required by the [pinned provider's encryption configuration](https://raw.githubusercontent.com/hashicorp/terraform-provider-aws/v6.70.0/website/docs/r/s3_bucket_server_side_encryption_configuration.html.markdown).
Their policies require no KMS upload header.
No customer encryption key enters OpenTofu. The stream's bucket default is S3's
AES256 encryption; callers still supply their customer key for stream requests.

Snapshots default to the named regional KMS key. Their policies allow uploads
without encryption headers, which use that default, and deny explicit other
algorithms, keys or customer-key encryption. Bucket keys stay disabled so later
permissions can restrict encryption contexts to object prefixes. Snapshot
replication explicitly includes KMS-encrypted objects and names the Paris key.
The [rule](../deploy/aws/modules/storage/replication.tf) selects files marked
`schedule=daily` under `snapshots/` for S3 Standard storage. Delete-marker
replication stays disabled.

**Rollout order for monthly copies (A2330).** Leave weekly service off.
Before enabling either schedule, follow the [recovery deployment order](waitron-integration-contract.md#weekly-backups-a2330-local-only).
A daily file without the mark would miss its Paris copy. With separate deployment
approval, give the account server the tagging permission below and deploy the
server that marks daily snapshots on creation. Keep the old copy rule until
you see a newly marked daily snapshot in Spain and its matching copy in Paris.
Only then switch to the daily filter and check another daily copy in both places.

Give the worker the three Paris permissions below before rehearsing weekly service.
For a monthly restore, the restore role also needs `s3:GetObject` under
`snapshots/` in Paris and `kms:Decrypt` through Paris S3 for those snapshots.
See the [role check](../deploy/aws/modules/workload-permissions/tests/custody.tftest.hcl)
and the [one-file grant test](../packages/backups/test/capture-config.test.ts).
It asks for a new copy in Glacier Instant Retrieval, then checks the stored size and
checksum before counting that month. Test a retry with the same name, a refused
write outside `snapshots/` and recovery without Spain before activation.
The [local storage tests](../packages/backups/test/destroy.test.ts) use imitation
storage. They cannot establish what the deployed roles allow. On 29 December 2026 Amazon
[accepted the worker's copy to Paris](#try-the-workers-deletion-once-on-real-storage), with the daily filter in place,
from a throwaway role without our own encryption keys. The three tests above were not part of that try.

All four buckets block public access, deny insecure connections and foreign
accounts, retain versions and refuse ordinary OpenTofu bucket deletion. All four
abort incomplete multipart uploads after seven days. The live copy changes
frequently, so Spain’s stream bucket expires superseded or deleted versions
under `streams/` after one day and clears empty delete markers. It keeps current
files. The snapshot buckets have no age rule for completed files. The existing
catalogue selects daily snapshots for 30 days, monthly snapshots for 12 calendar
months and protects the last verified snapshot; bucket age alone cannot make
that decision. So no bucket rule destroys an expired snapshot: the
[backup worker does, by name](authenticated-captures.md#delete-expired-copies-for-good), with
[its own rights](#what-the-backup-worker-may-do-in-storage). These declarations enable neither Object Lock nor automatic
venue deletion. D101 owns the exit policy; P1 must qualify worker wiring to the
country's existing snapshot catalogue. No retired P3 schema split is required.

The custody fixture now attaches scoped replication and workload policies after
the bucket, database and key references exist. Bucket policies themselves only
deny access; the separate role policies supply the grants. The local plans
establish configuration bindings, not live replication, key recoverability or
restore success. P7's separately authorised recovery rehearsal must establish
those, including retained application keys.


## Keep application keys separate from infrastructure permissions

An encrypted S3 copy cannot recover an application key that you never copied.
The custody module therefore declares four separate KMS keys in each region:
storage, database, secrets and logs. KMS protects provider encryption; application
keys remain separate secret values. Check the base keys, scoped permissions and
composed database/storage fixture together:

```sh
node deploy/aws/check.mjs --suite custody
```

The global plan keeps its regional encryption keys and has no application
secret shells or replicas. If you find protected global secrets in a separately
authorised state, stop at OpenTofu's destruction guard and check ownership.
Spain declares backup-master-key, email-key-ring,
installation-signing, gateway-signing and wireguard shells in Spain, with Paris
replicas. Each replica names the destination region's secrets key.
[Secrets Manager keeps the same secret name and suffix across regions](https://docs.aws.amazon.com/secretsmanager/latest/userguide/replicate-secrets.html),
so the recovery handoff changes only the ARN's region. An ARN is a resource
reference, not its contents. The declarations never generate, read or write
secret values, and the shells are empty until a separately authorised procedure
populates them.

All symmetric KMS keys rotate and use a 30-day deletion window. Keys and secret
shells refuse ordinary OpenTofu destruction, and secret shells keep a 30-day
recovery window without overwriting existing replicas. These declarations do
not prevent an authorised administrator from changing policy or deleting data.
Before enabling recovery, retain every master-key version and email-key-ring
entry still needed by snapshots or encrypted email. Do not rely on unlabelled
Secrets Manager versions as an archive, or remove an old KMS key while retained
provider backups still depend on it. Empty shell replicas prove no retained key
bytes; population, retention and restore need their own live receipts.

Supply three distinct same-account roles named
`waitron-<scope>-deployment`, `waitron-<scope>-key-administration` and
`waitron-<scope>-recovery`. The key administrator can manage key policy; runtime
roles receive no administration or policy-changing rights. A later authorised
bootstrap must use the key administrator for key creation and policy updates,
with AWS's policy-lockout safety check retained. The custody module binds key
creation and policy changes to `aws.keys` and `aws.backup_keys`; deployment
continues to own secret metadata and the replication role. It checks each key
administrator's actual account and region against the deployment scope. Pass all
four aliases explicitly when you compose it. Both independent roots pass these
separate deployment and key-administration bindings to custody. The KMS key
policy delegates only enumerated use operations to IAM policies in the same account. Its `Resource = "*"` means
[the key to which that policy is attached](https://docs.aws.amazon.com/kms/latest/developerguide/key-policy-default.html),
not every key. No wildcard Allow action or principal is generated. S3 object
resources end in `streams/*`, `snapshots/*` or, for the uploads that the account server and
the backup worker handle, `incoming/*`, because permissions apply to the objects under those exact prefixes.

Each cell gets its own signed EKS identity provider and roles. Trust requires
[the exact audience and service-account subject](https://docs.aws.amazon.com/eks/latest/userguide/associate-service-account-role.html),
using `sts.amazonaws.com`, the agreed country/global namespace and the role's
identically named service account. Role names include both scope and cell.
Unknown roles, wildcard accounts, escaped namespaces and crossed country
references refuse. Portal has no AWS grants. Other roles read only their named
application secrets through the primary secrets key, and three of them also have rights in storage. The
[account server](#what-the-account-server-may-do-in-storage) can store and read snapshots, but not destroy them. The
backup worker can read and [destroy them](#what-the-backup-worker-may-do-in-storage) and copy Spanish snapshots to Paris. The verifier
can only read them. None of the three receives the RDS administrator secret.
Application deployment still needs restricted database
users and runtime credentials; these declarations do not make the RDS administrator
an application user. The console's admin-only database reduction belongs to D112-S.

S3's replication role trusts only the Spanish snapshot bucket in the named account.
Its attached policy reads source metadata and versions, writes only the matching
cold prefixes and explicitly denies source writes. KMS permissions name the
source-decrypt and destination-encrypt keys, regional S3 services and snapshot
object contexts. The separate recovery policy attaches to the supplied recovery
role, never a machine role. It reads cold application secrets and retained
object versions with matching destination decrypt contexts. It grants no key
changes, object deletion, database restoration or venue activation. Global has
no venue storage, country-only roles or S3 replication policy.

Instantiate `workload-permissions` once per cell for its own identity provider,
roles and runtime policies. Instantiate `scope-permissions` once per scope for
recovery and replication; it consumes the completed key, store and database
references and creates no cell identity. The two-cell fixture checks seven
runtime policies and eight roles in each country cell, plus two shared policies. Each country cell with
storage also has two roles with their own policies, one for
[restores](#what-the-account-server-may-do-in-storage) and one for live copies.
The policy tests check actions, resource references and encryption contexts for
both sets. Global outputs an empty policy attachment map.

The country root derives planned bucket names from its authenticated account and
passes them to the shared policies. The replication-role reference waits for
its attached source policy before storage can configure replication; independent
bucket reads keep their normal planning behavior. The storage output must match
those planned names and keys, so naming drift cannot silently leave replication bound to another
store. The global root has no venue store.
This describes installation order; mocked plans cannot qualify AWS policy
enforcement or service readiness. Before any later authorised deployment,
qualify source/destination permissions, then restore both retained objects and
the matching application keys.
P1 must mount the existing runtime contracts through authenticated integration:
a KMS reference cannot replace the 64 hexadecimal characters expected in
`CLOUD_BACKUP_MASTER_KEY`, and an email-key-ring reference cannot replace
`CLOUD_EMAIL_KEYS` and `CLOUD_EMAIL_ACTIVE_KEY_ID`. Leave `streamRole` out of `CLOUD_BACKUP_AUTHORITY` until the box
can renew its session and the paid restart has passed. With that role alongside
`restoreRole`, the server asks for 15 minutes under `streams/<venue id>/`.
The writer can list, read, put and delete current objects. The observer reads
only `current.json`. Recovery can list and read. The account server supplies
these limits on each request. The role itself covers all venues in the stream
bucket, so a compromised account server could omit those limits. Once you apply
the roles, this risk exists even if you leave `streamRole` unset. A deletion can
become permanent when the old version expires under the one-day rule. Paris
receives no live copy.
RDS manages its separate administrator secret; P7 must restore or reissue
credentials during recovery instead of assuming that secret is replicated.

### What the backup worker may do in storage

These are the worker's requests to Amazon in `packages/backups/src/`, and the right that each one needs.
They are declared and checked as mocked plans, and in force nowhere. A throwaway role with the same rights for storage, but
none for our own encryption keys, [worked at Amazon](#try-the-workers-deletion-once-on-real-storage) on 29 December 2026.

| Request | Right | Where |
| --- | --- | --- |
| Read a copy, to check it | `s3:GetObject`, with the storage key's `kms:Decrypt` | `snapshots/` in Spain |
| Ask whether one version has been copied to Paris | `s3:GetObjectVersion` | `snapshots/` in Spain |
| List every version of one name | `s3:ListBucketVersions` | both snapshot buckets, names under `snapshots/` or `incoming/` only |
| Read the copy rule, which names the Paris bucket | `s3:GetReplicationConfiguration` | the bucket in Spain |
| Destroy one version, or one deletion marker, by its name | `s3:DeleteObjectVersion` | `snapshots/` in both places, `incoming/` in Spain |

The [worker policy](../deploy/aws/modules/workload-permissions/main.tf) adds three grants for monthly copies.

- `CreateMonth` allows `s3:PutObject` under `snapshots/` in Paris with a Spanish snapshot source and `If-None-Match: *`.
- `ReadMonth` allows `s3:GetObject` there. Checking a receipt after a lost reply uses metadata, but the permission also allows reading the contents.
- `MonthEncryption` allows `kms:GenerateDataKey` and `kms:Decrypt` with the Paris storage key through S3 in Paris for those snapshot names.

The worker has no `s3:DeleteObject`, the
ordinary delete that only hides a file. It has no `s3:ListBucket` either. By
[Amazon's page](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html) the answer about something missing is then "forbidden", not "not found". With that answer from imitation storage, the pass
stopped before deleting anything and the next one finished.

**A destroyed copy cannot be brought back. Whoever takes over the worker, or the account server, which uses the same
database user, can destroy every copy that these rights reach.** The module covers its one pair of
snapshot buckets, which [every venue is to share](authenticated-captures.md#assign-storage-to-a-real-venue).

In the cluster the worker needs no key in its settings: at Amazon's own address it uses the role it runs under. On
today's single machine it needs a key (`CLOUD_BACKUP_ACCESS_KEY`) that belongs to an identity with these rights, and no set-up
file here makes one.

### What the account server may do in storage

**Somebody who takes over the account server can read every restaurant's backups.** Its role reads every copy, and
also the backup master key that opens them, because the server needs that key to start.

For snapshots, these are the server's requests to Amazon and the rights that its role, `waitron-es-<cell>-api`, has in the bucket in
Spain. They are declared, checked only as mocked plans and against imitation storage on one computer, and in force
nowhere.

| Request | Right | Where |
| --- | --- | --- |
| Sign the link with which a box uploads | `s3:PutObject`, only if the name is free, with the storage key's `kms:GenerateDataKey` | `incoming/` |
| Read the upload, to compare it with what the box said | `s3:GetObject`, with `kms:Decrypt` | `incoming/` |
| Mark a daily snapshot on creation | `s3:PutObjectTagging` restricted to `schedule=daily` | `snapshots/` |
| Store the finished copy | `s3:PutObject`, only if the name is free, with `kms:GenerateDataKey` | `snapshots/` |
| Remove the upload, in the ordinary way | `s3:DeleteObject` | `incoming/` |
| Read a finished copy, for an owner's download or when a repeated store finds the file already there | `s3:GetObject`, with `kms:Decrypt` | `snapshots/` |
| Check for a weekly file without downloading it | `s3:ListBucket` with a prefix under `snapshots/` | Spanish snapshot bucket |

The tagging permission also allows setting that mark later on an existing snapshot.
The [upload code](../packages/backups/src/storage.ts) includes it in the conditional create request.

The listing right also lets anyone holding the server's storage credentials
discover all names under `snapshots/` without access to the database.

Before enabling weekly backups, rehearse with the same storage identity the
deployed account server uses (its role in the cluster, its own key on the single machine).
List the name of a known snapshot under `snapshots/`, then a name you know is
absent. Check that the first listing returns the file and the second succeeds
with no files. A refused listing gives `unknown` without a separate warning.
Without this right, including on today's single machine, a missing file with
no recorded failure or completed deletion gives `unknown`. The
[local test](../packages/backups/test/amazon-rights.test.ts) removes the right
in imitation storage.

"Only if the name is free" is the condition `"Null": {"s3:if-none-match": "false"}` on the right
([Amazon's page](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes-enforce.html)). The server
always asks for this, in the box's link too. With the condition, a stolen server cannot overwrite a finished snapshot.
It cannot hide or destroy a finished snapshot through storage either. Through the shared database it can still order the
worker to destroy copies. The stream role can overwrite or delete current live files.

**For a restore** the server takes on a second role, `waitron-es-<cell>-restore`, for 15 minutes, with a rule that names
one file, and gives the box that key. The role reads finished copies and nothing else, and only that cell's `api` role
may take it. If the `api` role is ever deleted and made again, apply the set-up again: until then
[Amazon does not recognise the new one](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_principal.html).
Put the restore role's full name in [`CLOUD_BACKUP_AUTHORITY`](authenticated-captures.md#enable-the-local-adapter).

**To stop a thief, remove permissions from all three roles**, `api`, `restore` and `stream`. Stopping the server is not enough. The cluster gives it a sign-in
file that lasts [24 hours by default](https://github.com/aws/amazon-eks-pod-identity-webhook). Whoever copied the file can
go on for about 26 hours: until it ends, then an hour for each role (read, not tried). Amazon's "Revoke active sessions" is
not enough either: it [does not touch](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_revoke-sessions.html)
whoever signs in again afterwards.

**Still missing before it runs:**

- The cluster files give the account server no `CLOUD_BACKUP_` setting (`deploy/kubernetes/country-runtime.mjs`), and
  no output of this set-up names the restore role.
- An `AWS_ACCESS_KEY_ID` in the server's environment wins over its role. The cluster files set none; keep it so.
- On the single machine that runs today these roles do not work: only the cluster can take the `api` role. There
  somebody would have to make a user, its rights and a restore role that trusts it by hand.

### Try the worker's deletion once on real storage

**Tried on 29 December 2026 in Staging, with the owner's sign-in: passed, and nothing was left behind.** Two scripts did it,
with throwaway buckets, roles and copy rule in Spain and Paris. They used Cloud's real page and worker at commit 4629e8958,
with a database of their own. The backups were made up, about 4 KB each, and the scripts entered their passed checks.
The scripts and records are not in this repository.

- Daily backups: one ordered on the page was destroyed in both places. Everything else stayed the same, byte for byte.
- Weekly backups: Amazon accepted the worker's own copy of each month to Paris. The worker then deleted the files due in
  Spain, the oldest month in Paris, and two months ordered on the page.
- Not tried at Amazon: the account server storing, marking or giving back a backup (the scripts stored the files and set
  the daily mark), the regional KMS keys, the check seven days after a deletion, restoring a month that is only in Paris,
  a backup of real size, the backup checker, a real box, and the roles of the cluster.

The commands below try only the deletion, by hand, with a copy rule for every file under `snapshots/` instead of the daily
filter. They were tried only against imitation storage. Running them is a live step: the owner approves it first, and runs it. They use Amazon's own encryption, and do
not start the worker or touch Cloud's database.

**Cost:** under one US cent: about 60 requests, the dearest $0.0053 per 1,000
([prices](https://aws.amazon.com/s3/pricing/), read 25 December 2026), and a few bytes stored and copied.
**Time:** the commands take minutes (an estimate), plus a wait of 15 minutes in step 2. Copying to Paris can take
[24 to 48 hours, without a promise](https://docs.aws.amazon.com/AmazonS3/latest/userguide/replication.html).
The two buckets can wait meanwhile.

Use the account named **Staging**, not Waitron Dev: that one belongs to an outside organisation whose rule refuses Paris.
You need the AWS command line, an administrator sign-in to Staging that is not the account's root sign-in (step 1
checks this), and a Cloud checkout after `pnpm install`. The account must allow both regions. Spain (`eu-south-2`) is
off until somebody enables it. Paris (`eu-west-3`) is on by default and cannot be switched off
([Amazon's list](https://docs.aws.amazon.com/accounts/latest/reference/manage-acct-regions.html)). Step 1 checks both.
An organisation's rule can still refuse a region that is on; step 2 would show that. Run every step from the checkout's top folder. **If a step shows
anything else than what is written here, stop, keep the output, and clean up.**

1. Name everything, once. The number printed must be Staging's. **Write down the printed line.** In a new
   terminal, set the same names again with the written `run` and `id` instead of new ones, and define the functions of
   steps 5, 6 and 8 again before you go on. Do not store the files twice.

   ```sh
   export AWS_PROFILE='<Staging profile>' AWS_PAGER=''
   account=$(aws sts get-caller-identity --query Account --output text)
   run=waitron-throwaway-$(date -u +%Y%m%d%H%M%S)
   spain=$run-spain paris=$run-paris id=throwaway-$(date -u +%H%M%S)
   echo "$account $run $id"
   ```

   Then see which kind of sign-in this is:

   ```sh
   aws sts get-caller-identity --query Arn --output text
   ```

   The line must contain `:user/` or `:assumed-role/`, for an administrator. **If it ends in `:root`, stop:** that is
   the account's root sign-in, made with the email address that opened the account. Amazon
   [does not let it take on a role](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_switch-role-cli.html),
   so step 6 would fail. [`aws login`](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html) takes
   over a web sign-in, a root one too, so sign in to the web page as an administrator first. If Staging has no
   administrator other than root, making one needs the owner's approval.

   Then check that both regions are on. This only reads
   ([Amazon's page](https://docs.aws.amazon.com/cli/latest/reference/account/get-region-opt-status.html)):

   ```sh
   for region in eu-south-2 eu-west-3; do
     aws account get-region-opt-status --region-name "$region" --query '[RegionName,RegionOptStatus]' --output text
   done
   ```

   Spain must say `ENABLED` and Paris `ENABLED_BY_DEFAULT`. `DISABLED` for Spain means that somebody must first enable
   it for the account, with the owner's approval. `ENABLING` means wait: it takes minutes, sometimes several hours.

2. Make the two buckets. Each `get-bucket-versioning` must answer `Enabled`. Then wait 15 minutes before step 5, as
   [Amazon advises](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutBucketVersioning.html) after versions are
   first switched on.

   ```sh
   make() {
     aws s3api create-bucket --bucket "$1" --region "$2" --create-bucket-configuration "LocationConstraint=$2" &&
       aws s3api put-bucket-versioning --bucket "$1" --region "$2" --versioning-configuration Status=Enabled &&
       aws s3api get-bucket-versioning --bucket "$1" --region "$2" --query Status --output text
   }
   make "$spain" eu-south-2
   make "$paris" eu-west-3
   ```

3. Make two roles: one that Amazon uses to copy, and one with the worker's storage rights for this pair,
   except those for the monthly copy and for our own encryption keys.

   ```sh
   aws iam create-role --role-name "$run-copier" --assume-role-policy-document \
     '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"s3.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
   aws iam put-role-policy --role-name "$run-copier" --policy-name copy --policy-document '{"Version":"2012-10-17","Statement":[
     {"Effect":"Allow","Action":["s3:GetReplicationConfiguration","s3:ListBucket"],"Resource":"arn:aws:s3:::'"$spain"'"},
     {"Effect":"Allow","Action":["s3:GetObjectVersionForReplication","s3:GetObjectVersionAcl","s3:GetObjectVersionTagging"],"Resource":"arn:aws:s3:::'"$spain"'/snapshots/*"},
     {"Effect":"Allow","Action":["s3:ReplicateObject","s3:ReplicateTags"],"Resource":"arn:aws:s3:::'"$paris"'/snapshots/*"}]}'
   aws iam create-role --role-name "$run-worker" --assume-role-policy-document \
     '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"AWS":"arn:aws:iam::'"$account"':root"},"Action":"sts:AssumeRole"}]}'
   aws iam put-role-policy --role-name "$run-worker" --policy-name worker --policy-document '{"Version":"2012-10-17","Statement":[
     {"Effect":"Allow","Action":["s3:GetObject","s3:GetObjectVersion"],"Resource":"arn:aws:s3:::'"$spain"'/snapshots/*"},
     {"Effect":"Allow","Action":["s3:ListBucketVersions"],"Resource":["arn:aws:s3:::'"$spain"'","arn:aws:s3:::'"$paris"'"],
      "Condition":{"StringLike":{"s3:prefix":["snapshots/*","incoming/*"]}}},
     {"Effect":"Allow","Action":["s3:GetReplicationConfiguration"],"Resource":"arn:aws:s3:::'"$spain"'"},
     {"Effect":"Allow","Action":["s3:DeleteObjectVersion"],"Resource":["arn:aws:s3:::'"$spain"'/snapshots/*","arn:aws:s3:::'"$spain"'/incoming/*","arn:aws:s3:::'"$paris"'/snapshots/*"]}]}'
   ```

4. Add the copy rule. A new role can take a minute to work: if Amazon refuses, wait and repeat. The
   last command must show one rule, `Enabled`, with the prefix `snapshots/` and the Paris bucket.

   ```sh
   aws s3api put-bucket-replication --bucket "$spain" --region eu-south-2 --replication-configuration '{
     "Role":"arn:aws:iam::'"$account"':role/'"$run"'-copier","Rules":[{"ID":"cold","Priority":1,"Status":"Enabled",
     "Filter":{"Prefix":"snapshots/"},"DeleteMarkerReplication":{"Status":"Disabled"},
     "Destination":{"Bucket":"arn:aws:s3:::'"$paris"'","StorageClass":"STANDARD"}}]}'
   aws s3api get-bucket-replication --bucket "$spain" --region eu-south-2
   ```

5. Store two versions of one snapshot and one upload, then look.

   ```sh
   work=$(mktemp -d) && echo one > "$work/one" && echo two > "$work/two"
   for text in one two; do
     aws s3api put-object --bucket "$spain" --region eu-south-2 --key "snapshots/$id" --body "$work/$text"
   done
   aws s3api put-object --bucket "$spain" --region eu-south-2 --key "incoming/$id" --body "$work/one"
   versions() {
     aws s3api list-object-versions --bucket "$1" --region "$2" --output text \
       --query '[Versions,DeleteMarkers][] | [?Key].[Key,VersionId]'
   }
   look() {
     echo Spain; versions "$spain" eu-south-2
     echo Paris; versions "$paris" eu-west-3
     versions "$spain" eu-south-2 | while read -r key version; do
       aws s3api head-object --bucket "$spain" --region eu-south-2 --key "$key" --version-id "$version" \
         --query '[VersionId,ReplicationStatus]' --output text
     done
   }
   look
   ```

   Spain must show two versions of `snapshots/…` and one of `incoming/…`. Repeat `look` until both snapshot
   versions say `COMPLETED` and Paris shows the same two version names. The upload must stay out of Paris and
   say `None`. `FAILED` means that the copy rule or its role is wrong.

6. Become the worker for an hour, and check that it cannot delete in the ordinary way. This must answer
   `AccessDenied`, and `look` must show what it showed before.

   ```sh
   WORKER=$(aws sts assume-role --region eu-south-2 --role-arn "arn:aws:iam::${account}:role/$run-worker" \
     --role-session-name throwaway --query Credentials --output json)
   as_worker() {
     WORKER="$WORKER" SPAIN="$spain" ID="$id" node --input-type=module -e '
       import {CleanupObjects} from "./packages/backups/src/destroy.ts";
       import {BackupObjects} from "./packages/backups/src/storage.ts";
       const {WORKER, SPAIN, ID} = process.env, w = JSON.parse(WORKER);
       const place = region => ({endpoint: `https://s3.${region}.amazonaws.com`, region});
       const first = {...place("eu-south-2"), bucket: SPAIN};
       const key = {accessKeyId: w.AccessKeyId, secretAccessKey: w.SecretAccessKey, sessionToken: w.SessionToken};
       const worker = new CleanupObjects(first, place("eu-west-3"), key), ordinary = new BackupObjects(first, key);
       const say = async (name, act) => console.log(name, await act().then(r => JSON.stringify(r) ?? "done", e => e.name + ": " + e.message));
       const [step] = process.argv.slice(1);
       if (step === "ordinary") await say("ordinary delete", () => ordinary.remove("snapshots/" + ID));
       else {
         await say("before", () => worker.look("snapshots/" + ID));
         await say("snapshot", () => worker.remove("snapshots/" + ID));
         await say("upload", () => worker.remove("incoming/" + ID));
         await say("after", () => worker.look("snapshots/" + ID));
       }
       worker.close(); ordinary.close();' "$1"
   }
   as_worker ordinary
   look
   ```

7. Destroy for good, with the worker's own code and rights, from the checkout's top folder.

   ```sh
   as_worker destroy
   look
   ```

   It must print `before` with two versions under `main` and two under `second`, `snapshot done`, `upload done`, and
   `after {"main":[],"second":[]}`. Then `look`, with your own sign-in, must show nothing under Spain or
   Paris: no version and no deletion marker. `backup.copy_on_its_way` means that copying has not finished: go back
   to `look`, and repeat step 6 first if its hour is over. `AccessDenied` names a right that is missing or a role
   that is still too new: wait a minute and repeat once.

8. Clean up, also after a failure. First define the two helpers. `empty` refuses any bucket that is not a throwaway one.

   ```sh
   versions() {
     aws s3api list-object-versions --bucket "$1" --region "$2" --output text \
       --query '[Versions,DeleteMarkers][] | [?Key].[Key,VersionId]'
   }
   empty() {
     case "$1" in waitron-throwaway-?*) ;; *) echo "not a throwaway bucket: $1"; return 1 ;; esac
     versions "$1" "$2" | while read -r key version; do
       aws s3api delete-object --bucket "$1" --region "$2" --key "$key" --version-id "$version"
     done
   }
   ```

   A copy still on its way can arrive late, and then Amazon refuses to delete that bucket because it is not empty:
   repeat this block.

   ```sh
   aws s3api delete-bucket-replication --bucket "$spain" --region eu-south-2
   empty "$spain" eu-south-2
   empty "$paris" eu-west-3
   aws s3api delete-bucket --bucket "$spain" --region eu-south-2
   aws s3api delete-bucket --bucket "$paris" --region eu-west-3
   aws iam delete-role-policy --role-name "$run-copier" --policy-name copy
   aws iam delete-role --role-name "$run-copier"
   aws iam delete-role-policy --role-name "$run-worker" --policy-name worker
   aws iam delete-role --role-name "$run-worker"
   [ -d "$work" ] && rm "$work/one" "$work/two" && rmdir "$work"; unset WORKER
   aws s3api list-buckets --query "Buckets[?starts_with(Name, 'waitron-throwaway-')].Name" --output text
   aws iam list-roles --query "Roles[?starts_with(RoleName, 'waitron-throwaway-')].RoleName" --output text
   ```

   The last two commands must print nothing. Save the output of steps 4 to 8, without the account number, as the
   evidence.

## Retain infrastructure evidence and expose signals

You need local evidence before you can investigate a failed service. The
observability module declares primary-region destinations for EKS control-plane
logs, Container Insights performance records, PostgreSQL logs and VPC flow
metadata. It creates no application request-body logger or secret-value reader.
The VPC destination receives only the named network metadata fields. These
configuration checks do not establish that upstream audit payloads redact every
sensitive value. Qualify those payloads before collecting production records.

Operational destinations use your scope's regional log key and retain 30 days by
default. A regional CloudTrail records management events, validates log files and
delivers them to a private, versioned, encrypted audit bucket. Its lifecycle
expires current objects after 90 days and retains noncurrent versions for 90 days
after replacement; deletion in a versioned bucket is not an exact 90-day physical
purge. These defaults still need D101 and legal review. Operational retention must
be a supported CloudWatch duration of at most 365 days; audit retention must be
whole days from 1 through 365. Zero, which would keep CloudWatch logs indefinitely,
is refused.

The custody module remains the sole owner of key policies. Supply the same exact
cell names through its `observability_cells` input and the observability module's
resource input. Its primary log key admits only the named regional log-group
contexts, audit trail, budget and infrastructure alarms. Operational services gain
no permissions on the cold keys or other key purposes. The flow-log delivery role
can write only its own streams; its broader log-group discovery permission is
read-only and restricted to the primary region. CloudTrail's bucket delivery and
SNS publishing policies require the named service sources in this account.

The operator SNS topic is an encrypted notification destination. It has no
subscription or customer email address. A monthly AWS Budget takes your positive
USD threshold as an external input and sends actual and forecast notifications
when that threshold is exceeded. This is no cost estimate or spending stop.
Named alarms observe database free space below 1 GiB, at least 80 database
connections, failed EKS nodes and failed S3 replication operations. They send only
to that topic, take no repair action and leave missing metrics unknown. One bad minute
raises the snapshot replication alarm because a failed copy may show only once. The
other alarms need two. Review those engineering thresholds against measured capacity before deployment.

[Failed replication metrics](https://docs.aws.amazon.com/AmazonS3/latest/userguide/repl-metrics.html)
belong to the source region and identify the exact source bucket, destination and
`cold` rule. The existing replication declarations now enable these metrics
without Replication Time Control or an availability promise. Metrics can incur
separate charges during a later authorised deployment. Node signals use
[Container Insights' failed-node count](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Container-Insights-metrics-EKS.html);
the collector must be installed before it emits that metric.

Both roots now connect their primary network and planned resource names to the
evidence module. Log destinations precede EKS and RDS creation; PostgreSQL exports
are enabled. Custody and evidence use the same cell names. The
[Spain practice render](superpowers/plans/2026-11-30-d667-spain-layout-build.md#render-the-pinned-release-and-workloads)
includes the pinned node collector for `es-01`. The booked rehearsal checks that its
role can publish a sample. The module's mocked plans establish declarations
and refusal checks. They do not prove live service delivery, mail, paging, legal
retention or monitoring availability. Before
any separately authorised AWS rehearsal, exercise the
[CloudTrail key permissions](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/create-kms-key-policy-for-cloudtrail.html)
and [encrypted budget topic permissions](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-sns-policy.html)
with the actual regional services.

## Forward public traffic without taking a venue's TLS key

Each cell gets a network load balancer, called an NLB, across its three public
subnets. Cross-zone balancing lets each entry point forward to healthy nodes in
another zone. Run the isolated declaration checks with:

```sh
node deploy/aws/check.mjs --suite ingress
```

Supply the cell's scope and name, VPC, three public subnet references keyed by
zone ID, its node security group and the admitted public ports. Spain accepts
TCP 443 and UDP 51820; global accepts only TCP 443. Other ports, duplicate ports,
missing zones, duplicate subnet references and crossed scope names refuse.
The module checks the provider region and available zone IDs. Mocked references
cannot establish that the supplied subnets and node group actually belong to
that VPC or those zones; qualify those bindings before deployment.

TCP 443 forwards unchanged to instance targets on TCP 30443. The load balancer
holds no certificate or private key, so staff TLS still terminates at the
venue. P1's router owns the distinct Cloud API and customer-domain certificate
paths. The Spain rehearsal proxy terminates account HTTPS for the practice name
inside the gateway pod and passes staff TLS to the existing gateway listener.
Spain's WireGuard listener forwards UDP 51820 to UDP 31820. Both target
groups check TCP 30999 every ten seconds, with three successful or failed checks
to change health. That endpoint must report the actual service readiness;
an open TCP socket alone does not establish gateway or venue health.

The load balancer has its own security group from creation. Separate rule
resources own its paths; inline rule lists are omitted so they cannot revoke
those resources during a later authorised change. The added node rules admit only
its group on the target ports and readiness port; existing private cell-peer
paths stay under the cell module. Its outbound rules name only that cell's node
group. This follows AWS's [NLB security-group reference
pattern](https://docs.aws.amazon.com/elasticloadbalancing/latest/network/load-balancer-security-groups.html),
which also supports client-IP preservation. Nodes gain no public administration,
database or blanket inbound path. Proxy Protocol headers stay disabled, so the
load balancer does not prepend bytes to staff TLS or WireGuard packets.

The Spain country root attaches each cell’s two target groups to all three of
that cell’s managed worker groups. Auto Scaling registers instances as it launches
them. The `es-01` rehearsal render uses `externalTrafficPolicy: Cluster`
so any registered worker can forward TCP 30443 and UDP 31820 to the ready
gateway pod. TCP 30443 reaches the proxy and TCP 30999 reaches the gateway's
TCP listener. Pod readiness requires both the gateway's Lease and a listening
proxy. The load balancer's TCP check verifies a connection to the eligible
pod. Check account HTTPS and staff access separately before the first stop.
This policy can replace a client address with a worker address. Clients reported
under the same address share the gateway's connection and open-request limits. The practice
account sees the proxy's address, so public requests share its per-address limits.
Ordinary account routes allow 120 requests per minute and sign-in allows ten
attempts per minute from that address.
See the [Kubernetes source-IP behaviour](https://kubernetes.io/docs/tutorials/services/source-ip/#source-ip-for-services-with-typenodeport)
and the [Spain build plan](superpowers/plans/2026-11-30-d667-spain-layout-build.md).

In the ordinary handoff, `ingress.dns_name` and `ingress.zone_id` identify the
load balancer. In the practice handoff, those fields identify the public child
name and its zone. Both carry the public ports and target-group references.
Mocked plans and the renderer check the wiring. The booked rehearsal checks
live target registration, health transitions, the source addresses the gateway
sees, traffic continuity after a worker loss and firewall enforcement. P7 owns
regional recovery.

## Keep country DNS independent of the parent zone

A country must keep its public names when its workloads move. Spain owns the
public `es.waitron.io` zone in its own account; the global account owns
`waitron.io`. The DNS zone stays in the Spain account during a future Paris
runtime move. These declarations neither move a workload nor switch regional
records. Check them locally with:

```sh
node deploy/aws/check.mjs --suite dns
node --test deploy/aws/dns.test.mjs
```

Pass `scope` (`global` or `es`), its exact `zone_name`, and the zone choice to
`modules/dns`. `create_zone` defaults to false: supply `existing_zone_id` to
reference an existing public zone. Creation requires an explicit true and no
existing ID. A managed zone refuses destructive replacement and recursive
record deletion. Referencing an existing zone does not import it into resource
management. The public-name lookup must return the supplied ID; a mismatched ID
refuses. Resolve duplicate public zones outside this change before adoption.
The pinned provider's [zone lookup](https://raw.githubusercontent.com/hashicorp/terraform-provider-aws/v6.70.0/website/docs/d/route53_zone.html.markdown)
requires a unique match. The module returns `dns = {zone_id, name, name_servers}`.

Publish the country nameservers as an explicit protected handoff to the separate
`roots/delegation` entry point. This example uses synthetic inputs; keep actual
IDs and role credentials in protected external configuration:

```hcl
expected_account_id = "222222222222"
handoff = {
  version = 1
  parent_zone_id = "ZGLOBAL123"
  child_name = "es.waitron.io"
  child_name_servers = [
    "ns-1.awsdns-1.com", "ns-2.awsdns-2.net",
    "ns-3.awsdns-3.org", "ns-4.awsdns-4.co.uk"
  ]
}
```

Supply the four distinct Route 53 nameservers, including the com, net, org and
co.uk destinations. The root checks
the global account, Frankfurt provider region and exact public parent-zone ID.
It never reads country state or uses country credentials. The only DNS record
it declares is Spain's NS delegation in that parent, with a 300-second cache
lifetime and overwrite disabled. Existing delegation needs a separately
reviewed adoption procedure; no import or registrar operation runs here.

The module and delegation root declare separate, unattached IAM policies. Each
permits record changes in one exact hosted zone. The module permits A, AAAA,
CNAME, TXT and CAA records: global at the apex, Spain at its apex and below it.
It grants no NS or SOA change. Only the separate delegation policy permits NS,
for exactly `es.waitron.io` in the parent. Name, type and action conditions cover
every record in a change batch and require those keys to be present, following
[Route 53 condition rules](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/specifying-conditions-route53.html).
Attaching a policy to a role is later integration work. These allow statements
cannot constrain additional grants from other policies; qualify the effective
role permissions before any authorised deployment.

P1/runtime consumers own stable venue records and customer-domain certificates;
P4 owns action authority and P7 owns regional recovery. No venue record,
certificate, `waitron.app` zone or automatic failover is created here. The mocked
plans check names, references, refusals and policy declarations. They cannot
prove nameserver ownership from an external handoff, public DNS propagation,
registrar custody or live IAM enforcement. Verify those separately before any
provider operation.

## Bind each deployment root to its own account

A correct region is not enough to identify a deployment. Before a root can hand
references to a workload, you must supply its expected account and the exact
role for each provider. The independent `global` and `country` roots check
those bindings against all four provider identities and regions:

```sh
node --test --test-concurrency=1 deploy/aws/provider-bindings.test.mjs deploy/aws/global-plans.test.mjs deploy/aws/country-plans.test.mjs
```

Each root runs 29 mocked plans: the 27 original admission cases, a two-cell
network case and a refusal for an operator role from another account. You also need explicit `compute` inputs: a Kubernetes
version and operator role ARNs from the externally bound account. This account
check runs before network dependencies defer the cell module's identity reads.
The roots declare their primary network,
its cells and a database-client security group. Each cell waits for all network
routes and associations, then attaches that group to its node launch template
alongside the cell's own peer group. The composed database consumes that same
client group and the network's separate private database subnets.

`primary_topology` exposes these provisional network and cell references.
`deployment_admission` contains version, scope, country and region metadata.
Neither output is the complete P1 infrastructure handoff. The separate
`data_topology` output exposes the composed database, primary and backup key
references, and primary and backup secret references. The provisional
`storage_topology` output contains actual country stores or null for global,
shared policy attachment references and their admission result. Shared recovery
and replication permissions are composed. The provisional `workload_topology`
output maps each exact cell name to its workload roles and runtime policy
attachments. Global cells have only the console `api` role, with no runtime
policy attachments; Spain cells retain all eight country roles. Each cell consumes its own cluster identity,
namespace and service accounts, so adding a cell does not share cluster trust.
Country runtime policies use the same planned store names as shared recovery
and replication. The root's storage check binds those names and keys to the
actual stores before the outputs can form a complete handoff.
The provisional `evidence_topology` output contains the connected regional logs,
infrastructure signals and budget reference. `infrastructure_v1_by_cell` combines
these references into one complete version 1 object for each exact cell.

For the global root, supply exactly `global`, `global_backup`, `global_keys`
and `global_backup_keys` in `bindings`. Spain instead takes `country`,
`country_backup`, `country_keys` and `country_backup_keys`; it needs no global
account input. Every entry contains `expected_identity` and `role_arn`. All
four entries in a root name the same account. Deployment aliases assume
`waitron-<scope>-deployment`; key aliases assume
`waitron-<scope>-key-administration`, where `<scope>` is `global` or `es`.
The regions are fixed to Frankfurt/Ireland and Madrid/Paris respectively.

Keep these bindings and live backend settings outside Git. Each provider
allows only the expected account, and the plans independently check its
reported account and region. The tests use synthetic identities, not AWS
credentials. They cannot prove who may assume a role or what its effective
permissions allow.

The root tests supply distinct subnet references at the network module's output
boundary; the admission cases also replace cell outputs and the newly composed
data modules. Their original admission and two-cell assertions stay intact.
The separate composition cases plan the real custody, database, cell and shared
permission modules and per-cell workload permissions against the network fixture. Country composition also plans
actual storage. The policy dependency reaches only the replication role,
leaving bucket identity and region reads independent. Both one-
and two-cell cases require the same stores and shared policies. An independent
negative case refuses store references that differ from the policy targets.
Run the unmodified network suite separately:

```sh
node deploy/aws/check.mjs --suite network
node deploy/aws/check.mjs --suite cell
node --test deploy/aws/topology.test.mjs
```

The parsed root declarations check provider maps, each cell's subnet selection,
the complete-network dependency and the client-group attachment. The cell suite
checks the actual launch template, retaining its standalone peer-group checks.
These checks cover the connections between modules; they do not prove the entire
resource graph together in one mocked plan or qualify a live deployment.

To connect the management database, you also supply a `database` object with
`engine_version`, `parameter_family`, `instance_class`, `allocated_storage` and
`max_allocated_storage`, plus an explicit `recovery_role_arn`. These inputs have
no defaults. The recovery role must be `waitron-global-recovery` or
`waitron-es-recovery` in that root's account. Existing custody checks enforce
that binding independently of deployment and key administration.

Each database uses its own scope's database key and a different key in the
cold-copy region. The custody module uses the dedicated key-administration
providers for key resources. Its log-key contexts include every declared cell,
and evidence uses those same cell names. Secret shells retain their
backup references, but those references do not prove that secret values have
been populated or recovered.

```sh
node --test --test-concurrency=1 deploy/aws/global-plans.test.mjs deploy/aws/country-plans.test.mjs deploy/aws/topology.test.mjs
```

The integration suite runs 41 cases per root: 29 admission, six composition,
two ingress/DNS, two regional evidence and two complete handoff cases. The added
one-cell and two-cell cases require each cell's complete role references and
runtime attachment set. Admission cases replace workload outputs and supply a
complete cell reference to keep their existing admission assertions independent.
The data cases use different computed values for database keys
and other keys, then check the actual database output and every retained secret
reference. Frankfurt/Ireland use a different synthetic account from Madrid/Paris.
These are local mocked plans. They do not qualify role assumption, network
reachability, database recovery or provider availability.

Each cell has its own workload roles and identity provider. Version 1 has one
role reference per service, so you select one complete object for the cell you
intend to configure. Both roots export `infrastructure_v1_by_cell`, keyed by
exact cell name. Each value keeps the unchanged
[version 1 schema](../deploy/aws/contracts/infrastructure-v1.schema.json), contains
exactly that cell and names its matching roles. No service gains another cell's
identity trust.

Given an operator-supplied `tofu output -json` file from a separately authorised
deployment, select Spain's second cell locally:

```sh
node deploy/aws/handoff.mjs infrastructure-output.json es es-02 > es-02.json
```

The command prints the complete version 1 object for `es-02` without changing it.
Use `global` with an exact `global-01` style cell name for the global root.
An unknown cell, a different scope, an invalid schema or more than one embedded
cell produces an error and no JSON output. Selection checks those labels and the
schema; the producer tests establish the cluster, issuer and role relationships.
Use the unmodified output from the trusted root. Edited contents need independent
validation. The command only reads your file;
it does not initialise a backend, contact AWS or apply infrastructure.

The export converts subnet, target-group and cold-bucket maps to the arrays the
schema requires. Global has empty `secrets` and `recovery.secret_refs` maps,
null venue buckets, no bucket copies and no storage key references. Spain
includes both cold bucket names and their regional keys.
Log keys `rds`, `vpc`, `eks` and `metrics` carry the shared database/network logs
and the selected cell's exact cluster/performance logs. Infrastructure signals
and the budget remain shared by the scope. Recovery contains only cold-region
references and keeps `runtime_enabled` false.

Run the actual planned-output and selection checks with:

```sh
node --test deploy/aws/handoff.test.mjs
```

The one-cell and two-cell plans in both roots use distinct cell issuers, roles,
subnets and ingress targets. Their actual JSON outputs must match independently
specified complete objects and pass the unchanged schema. The selector also
refuses crossed scope/cell bindings and extra credential fields. These checks
qualify local mocked composition. String references cannot prove secret custody,
and P1 still needs its own runtime integration and provider qualification.

### Composed ingress and DNS

Each cell now receives its own ingress module through the scope's primary
provider. It uses the shared three-zone public network and that exact cell's
node security group. The agreed public ports stay TCP 443 for both scopes and
UDP 51820 for Spain only. The `edge_topology` output groups these ingress
references by exact cell and includes the scope's DNS zone and nameservers.
This output is provisional while the complete version 1 export is assembled.

Supply an explicit DNS selection to either independent root:

```hcl
dns = {
  create_zone      = false
  existing_zone_id = "ZEXTERNALZONEID"
}
```

Use the externally verified zone ID for your own scope. The global root names
`waitron.io`; Spain names `es.waitron.io`. The global root aliases `waitron.io`
and `console.waitron.io` to the first cell in sorted cell-name order. Both names
use the first cell’s HTTPS ingress, including when you configure several cells. Creation requires `create_zone = true`
and a null existing ID. This input only describes the selected path; it neither
imports nor changes a live zone during the local checks. Use the separate
delegation root for `es.waitron.io`. P1 still owns venue records and target
registration.

For the booked `es-01` rehearsal, use separate practice state and add
`practice = true` to the country `dns` input. Supply the verified public
`d667-practice.waitron.io` zone ID, or set `create_zone = true` with a null ID.
The plan points the child apex and wildcard at the cell's IPv4 load balancer.
Read the child nameservers from `edge_topology.dns` for the parent-zone operator.
The cell handoff carries the public apex and the child zone ID. Have the
parent-zone operator publish the child delegation by hand during the approved
rehearsal window. Ask that operator to remove the delegation at teardown before
you delete any child zone created for the rehearsal. OpenTofu protects a created
zone from deletion, so use the [practice teardown steps](superpowers/plans/2026-11-30-d667-real-spain-layout-cost.md#teardown).

The fixed integration suite runs one-cell and two-cell ingress/DNS cases for
both scopes. The one-cell Spain case checks the practice aliases and handoff.
The two-cell case checks the ordinary Spain zone and handoff. These mocked
plans use synthetic load balancer references. Check public DNS propagation and
certificate trust during the booked rehearsal.

### Composed evidence and log delivery

Clusters and databases need their encrypted log destinations before they start.
Both roots enforce that order, using known producer names to avoid a dependency
cycle.

Supply `budget_limit_usd` explicitly in each root. It must be positive; local
examples use a test threshold, not a proposed production budget. No subscription
or email recipient is created.

The root connects the primary VPC, exact database identifier, every declared cell
and the country's two cold-copy rules to its evidence module. Global has no venue
replication signals. Both roots use their primary log key. Deterministic producer
names let encrypted log destinations and delivery policies exist before EKS and
RDS start. PostgreSQL log export is enabled. The Spain practice collector uses
the `es-01` performance destination and its own role. Install and qualify a
collector for each other cell before relying on its node alarm.

Run the integration suite to check one-cell and two-cell evidence plans in each
scope:

```sh
node deploy/aws/check.mjs --suite integration
```

The complete output checks keep distinct per-cell log references, the shared
database and VPC destinations, the exact infrastructure signal set and the
external budget reference. These are mocked plans; live log delivery and
production retention remain unqualified.

## Review file readers

Before pushing an infrastructure change, review its file readers and their
[CI ownership](ci-documentation-audit.md#review-readers-instead-of-renewing-records).
The source checker copies HCL and provider locks; its runner reads that copy and
generated suite JSON. The tools build copies six named inputs, and the handoff
reader consumes its JSON schema and selected output. The infrastructure tests
read source, schemas, workflow wiring and their own scratch data. This review
adds no exemption for Cloud prose. Identity and gateway scripts, workspace
installation inputs and historical receipt certificates keep their existing
review boundaries. The separately frozen AWS installation remains inventoried.

## One owner-started Amazon experiment

The owner closed D621 on the [27 November Stockholm rehearsal](launch-evidence.md#the-stockholm-machine-loss-rehearsal-passed-once).
The old launch and fixture commands are in the [historical guide](https://github.com/waitron-io/waitron-cloud/blob/52081c74b07e6bc95657c353113c27b6002b9b78/docs/aws-infrastructure.md#one-owner-started-amazon-experiment).
The Spain layout still needs its own qualification. For an existing D618 stack, use the private configuration with `node scripts/amazon-run.mjs stop d618-<run-uuid>`.

To check whether a local Kubernetes cluster can schedule after losing one control
plane, run `node scripts/kubernetes-check.mjs --node-loss` in a Linux guest with
Kind 0.31.0, kubectl 1.34.3, Docker, at least 10 GiB of RAM and 30 GiB of free
disk. The command uses three control planes and a loopback API address. It stops
each node in turn, writes and reads a ConfigMap, and checks that a fresh pod runs
on a surviving node. Connection errors are retried within the 90-second outage
check. The command starts the stopped node at its original address and
checks that all three original etcd members, which store the cluster state, are
healthy. The check uses the pinned Kind image and needs no venue images.
A Linux guest with 15.6 GiB of RAM completed the three outage checks in 17.7,
17.2 and 12.9 seconds. The lowest sampled available memory was 13.4 GiB, and
the guest recorded no out-of-memory kills.
