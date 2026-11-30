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
gets no implicit administration grant. You still need a separately qualified private
operator connection and a recovery procedure before live use. No operator tunnel,
cluster login credentials or kubeconfig is created by this module.

The control plane and machines use separate service roles. Their managed policies
provide cluster operation, node registration, private registry pulls and the IPv4
network plugin. The network plugin initially uses the machine role, which remains
available to privileged host-network workloads; the metadata hop limit does not
isolate those workloads. Dedicated workload permissions and the cluster's OIDC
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
buckets in Paris. Global has no venue storage; its root must omit this module.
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
Their policies require no KMS upload header. AWS documents that [replication
preserves SSE-C without extra SSE-C permissions](https://docs.aws.amazon.com/AmazonS3/latest/userguide/replication-config-for-kms-objects.html).
No customer encryption key enters OpenTofu. The stream's bucket default is S3's
AES256 encryption; callers still supply their customer key for stream requests.

Snapshots default to the named regional KMS key. Their policies allow uploads
without encryption headers, which use that default, and deny explicit other
algorithms, keys or customer-key encryption. Bucket keys stay disabled so later
permissions can restrict encryption contexts to object prefixes. Snapshot
replication explicitly includes KMS-encrypted objects and names the Paris key.
Both copy rules select only their own adapter prefix, use S3 Standard storage
and leave delete-marker replication disabled.

All four buckets block public access, deny insecure connections and foreign
accounts, retain versions and refuse ordinary OpenTofu bucket deletion. The only bucket
age rule aborts incomplete multipart uploads after seven days. Completed and
noncurrent versions have no expiration or storage-class transition. The existing
catalogue selects daily snapshots for 30 days, monthly snapshots for 12 calendar
months and protects the last verified snapshot; bucket age alone cannot make
that decision. These declarations enable neither Object Lock nor automatic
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

Global declares email-key-ring and sign-in-signing secret shells in Frankfurt,
with Ireland replicas. Spain declares backup-master-key, email-key-ring,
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
resources end in `streams/*` or `snapshots/*` because permissions apply to the
objects under those exact adapter prefixes.

Each cell gets its own signed EKS identity provider and roles. Trust requires
[the exact audience and service-account subject](https://docs.aws.amazon.com/eks/latest/userguide/associate-service-account-role.html),
using `sts.amazonaws.com`, the agreed country/global namespace and the role's
identically named service account. Role names include both scope and cell.
Unknown roles, wildcard accounts, escaped namespaces and crossed country
references refuse. Portal has no AWS grants. Other roles read only their named
application secrets through the primary secrets key. The backup worker can read,
write and delete current snapshot objects for catalogue retention; the verifier
can only read them. Neither receives permanent object-version deletion or the
RDS administrator secret. Application deployment still needs restricted database
users and runtime credentials; these declarations do not make the RDS administrator
an application user. The console's admin-only database reduction belongs to D112-S.

S3's replication shell trusts only the source account's exact source buckets.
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
runtime policies and eight roles in each country cell, plus two shared policies.
The same exact action, resource and encryption-context checks cover both policy
sets. Global keeps only its shared recovery policy.

The country root derives planned bucket names from its authenticated account and
passes them to the shared policies. The replication-role reference waits for
its attached source policy before storage can configure replication; independent
bucket reads keep their normal planning behavior. The storage output must match
those planned names and keys, so naming drift cannot silently leave replication bound to another
store. The global root has only the shared recovery policy and no venue store.
This describes installation order; mocked plans cannot qualify AWS policy
enforcement or service readiness. Before any later authorised deployment,
qualify source/destination permissions, then restore both retained objects and
the matching application keys.
P1 must mount the existing runtime contracts through authenticated integration:
a KMS reference cannot replace the 64 hexadecimal characters expected in
`CLOUD_BACKUP_MASTER_KEY`, and an email-key-ring reference cannot replace
`CLOUD_EMAIL_KEYS` and `CLOUD_EMAIL_ACTIVE_KEY_ID`. The managed-stream credential
handoff still lacks STS session-token fields; extend that contract before
issuing temporary credentials rather than creating long-lived IAM access keys.
RDS manages its separate administrator secret; P7 must restore or reissue
credentials during recovery instead of assuming that secret is replicated.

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
to that topic, take no repair action and leave missing metrics unknown. Review
those engineering thresholds against measured capacity before deployment.

[Failed replication metrics](https://docs.aws.amazon.com/AmazonS3/latest/userguide/repl-metrics.html)
belong to the source region and identify the exact source bucket, destination and
`cold` rule. The existing replication declarations now enable these metrics
without Replication Time Control or an availability promise. Metrics can incur
separate charges during a later authorised deployment. Node signals use
[Container Insights' failed-node count](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Container-Insights-metrics-EKS.html);
the collector must be installed before it emits that metric.

Both roots now connect their primary network and planned resource names to the
evidence module. Log destinations precede EKS and RDS creation; PostgreSQL exports
are enabled. Custody and evidence use the same cell names. You still need to
qualify collector permissions with P1. The module's mocked plans establish declarations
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
paths. Spain's WireGuard listener forwards UDP 51820 to UDP 31820. Both target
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

P1 accepted these NodePorts and `externalTrafficPolicy: Cluster` in the recorded
handoff. P1 still owns matching Services, readiness semantics, node target
registration and a narrowly scoped controller role. P2 returns the load
balancer's DNS name, hosted-zone identifier, public ports and target-group
references keyed `https` and, for Spain, `wireguard`. It discovers no Kubernetes
workload and starts no target. Task 12 must compose those references with the
same cell's network. Actual health transitions, source-address handling through
Kubernetes, target binding, traffic continuity during a zone failure and live
firewall enforcement remain unqualified. P7 owns regional recovery; an ingress
health signal starts no venue and switches no regional DNS.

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
schema requires. Global has null venue buckets, no bucket copies and no storage
key references. Spain includes both cold bucket names and their regional keys.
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
imports nor changes a live zone during the local checks. Parent delegation stays
in the separate delegation root, and P1 still owns venue records and target
registration.

The fixed integration suite also runs one-cell and two-cell ingress/DNS cases
for both scopes. These plans use real ingress and DNS modules with distinct
synthetic load balancer references. They do not prove public reachability,
DNS propagation, certificate custody or target registration.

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
RDS start. PostgreSQL log export is enabled; Container Insights still needs P1's
collector and separately qualified permissions.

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

To test host loss on real machines, use `scripts/amazon-run.mjs`, with the
[bounded plan](superpowers/plans/2026-11-09-d618-bounded-amazon-run.md). This uses
CloudFormation because its deletion schedule can exist before the machines and run
without your laptop. The external roles survive deletion. The OpenTofu checks above
remain mocked. Native tests and template validation do not prove this Amazon run.

Run from a clean Cloud checkout on your x86 test box, with Node 26, Docker Buildx,
WireGuard tools, AWS CLI and your package-read token in `NODE_AUTH_TOKEN`.
Keep credentials and a mode-600 JSON file outside the repository. Set `D618_CONFIG`
to that file. Its keys are `region` (explicitly `eu-north-1` for tonight; no default), `account` (your practice account),
`image` (Stockholm's Debian 13 amd64 `ami-0d2679679834750c7`, rechecked before launch), `key` (`d618` in Stockholm), `sshKey`
(the private key path on the test box), `operatorCidr` (that box’s public IPv4 `/32`),
`stackRole` and `schedulerRole` (the two external role ARNs). For `measured-stops`,
set `rehearsedWaitronImage` to the full Docker image ID loaded from the passing
Linux rehearsal. For a Task 12 receipt, also set `rehearsedHead`, `rehearsedTree`
and `rehearsedArchiveSha256` to the same pins you used for Kind. Supply all
three on the dry run too. The launcher checks the committed source and the
archive it will send before building images or creating machines. The outside
helpers use the launch host's inspected Docker
image IDs. Kubernetes imports and the classic backup verifier use the saved
bundle's configuration digests. For other launch modes, set `waitronCheckout` to the Waitron
checkout containing the pinned verifier revision.
No package token or AWS credential is copied to the three machines.
Image build inputs must not inherit the caller's file-permission setting.
The launcher takes the image’s source files from the committed archive.
The launcher saves only Linux/AMD64 images and checks that the selected image
manifest, configuration and layer files are in the archive before creating machines.
A missing file stops the run there (`node --test scripts/amazon-run.test.mjs`).
The launcher uploads the image bundle once to machine 0. After all three machines
have mounted the existing WireGuard-protected NFS share, it copies the archive
through that share to machines 1 and 2, then removes the shared file before imports
and application checks. Each machine still imports and verifies its own images.
It prints the measured bytes and gives each archive copy a cutoff calculated at
10 Mbit/s plus 60 seconds. A 1,303,994,368-byte archive gets 1,103,196 ms per copy.
These are per-copy stall cutoffs; the unchanged 90-minute expiry covers setup and
both journeys too. Small-file copies and image-import limits remain unchanged.
The lane has not qualified an Amazon transfer; the owner reruns it after local checks.

Debian's containerd looks for network plugins in `/usr/lib/cni` by default. Machine
set-up points it at `/opt/cni/bin`, where Flannel and `kubernetes-cni` install theirs,
and at the pause image kubeadm lists. It stops with a plain message if containerd's
effective configuration disagrees or a base plugin is missing. Once the nodes are
Ready, the launcher refuses with `amazon.flannel_plugin` if a machine lacks Flannel's
plugin there, instead of waiting for pods.

SSH masters persist across long idle phases. Final cleanup requests their exit.
An outright killed launcher can
leave those connections alive until the disposable machines disappear.

First follow [the one-time practice-account setup](d618-account-setup.md) to create
the CLI identity, external roles and USD 10 deny-launch budget. Then check these
yourself in the same terminal, keeping part 4's explicit `REGION=eu-north-1`
selection and matching `region` in the run config; the lane has no account or
spending authority:

1. Confirm the isolated practice account and launcher identity with
   `aws sts get-caller-identity --profile d618`; require `assumed-role/d618-launcher/`.
   Confirm the account's [Paid Plan](d618-account-setup.md#check-the-account-plan-before-launching); the Free plan refuses these machines.
   Use Stockholm (`eu-north-1`) as chosen for tonight. If you already created the roles,
   follow the setup page's **Update existing roles for Stockholm** before proceeding.
2. Read the USD 10 budget with `aws budgets describe-budget --account-id "$ACCOUNT_ID" --budget-name D618`
   and its automatic deny-launch action with `aws budgets describe-budget-action --account-id "$ACCOUNT_ID" --budget-name D618 --action-id "$ACTION"`.
   Use the setup page’s simulations to check launcher denial and permitted deletion separately from the stack role’s EC2 termination.
   Check that the action covers the launching role and preserves teardown; billing delay prevents a hard USD 10 cap.
3. Read both external roles with `aws iam get-role --role-name "$ROLE"`. The stack role trusts
   CloudFormation and can manage the template’s EC2/network/schedule resources; the scheduler
   role trusts `scheduler.amazonaws.com`, can delete `d618-*` stacks and pass the stack role.
   Use the setup page’s three `iam:PassRole` checks: launcher to CloudFormation, stack to Scheduler, and Scheduler to CloudFormation.
4. Compare `aws service-quotas get-service-quota --service-code ec2 --quota-code L-1216C47A --region "$REGION"`
   with `aws ec2 describe-instances --region "$REGION" --filters Name=instance-state-name,Values=pending,running`.
   This is the **Running On-Demand Standard instances** quota: three `m7i.xlarge`
   machines need **12 vCPUs**. A limit of 8 cannot run D618; request **16** in Stockholm
   and wait for the granted value before retrying. The launcher refuses a quota below 12 before building.
   Existing usage must leave 12 standard vCPUs free. Check your AMI with
   `aws ec2 describe-images --image-ids "$IMAGE_ID" --region "$REGION"`; require official Debian 13, amd64 and root device `/dev/xvda`.
5. Read month-to-date spend with `aws ce get-cost-and-usage --time-period Start=YYYY-MM-01,End=YYYY-MM-DD --granularity MONTHLY --metrics UnblendedCost`
   (end is exclusive), then re-read the plan’s linked Stockholm prices.
   Before building, check that your installed CLI supports bypassing guest shutdown:
   `aws ec2 stop-instances --generate-cli-skeleton input | grep '"SkipOsShutdown"'`.
   This offline command must print the field; upgrade the CLI if it does not.
   The checked-in `StopExperimentWorker` statement in
   `deploy/kubernetes/bounded-amazon/setup/launcher-policy.json` allows
   `ec2:StopInstances` and `ec2:StartInstances` for every D618-tagged instance
   in the account and region, with no shutdown-parameter condition. Install the
   updated grant and check both actions with the setup page's simulations before
   running the already-built single stops or the all-machine restart.
6. Before each approved outside-venue rehearsal, run `node scripts/amazon-run.mjs measured-stops-dry-run`
   on the launch host from the same clean, installed Cloud checkout and with the same private
   `D618_CONFIG` you will use for the rehearsal. It checks local tools, imports, Docker networking,
   the Linux image bundle and the launch host’s public IPv4 against `operatorCidr`. The public
   address lookup uses public HTTPS. The dry run makes no AWS account API calls. Save its JSON receipt
   with the Cloud commit and bundled image IDs. After it passes, use
   `node scripts/amazon-run.mjs measured-stops > "$RECEIPT_FILE"` to save the
   result outside the checkout.
   Save and load the pinned Waitron image as described in the
   [run decision](superpowers/plans/2026-11-18-d621-run9-qualification.md).
   For the original in-cluster D618 check, use `node scripts/amazon-run.mjs start`.
   Keep the JSON result and stderr privately. The launch line records the mode and Cloud commit.
   In `measured-stops`, the `Waitron rehearsal image` line gives the bundled image ID.
   Open the stderr log with `umask 077` outside the launcher's scratch folder. It records the
   database writer's process start time and restart count. It keeps timestamps, levels, component
   names, reasons and PostgreSQL error codes from current and previous database logs, operator and Flux
   logs, and cluster events. When the same writer restarts, look for `writerRestart`. It records the
   liveness probe status and classifies the API and isolation errors between the first failed probe
   and the restart. Most of the evidence is in the previous container’s log. If the event is missing
   or the recorder cannot match it to a single restart, the launcher reads that log once from the
   start of the stage and marks the probe time and status unknown. An unavailable log is reported
   explicitly. A failed service check keeps the measured results in that private log and makes
   the rehearsal fail. The launcher continues through
   the remaining checks as long as it can verify each machine rejoined and meet the deadlines.
   The final retained backup read starts one minute before the hold ends. If it is still
   pending at the end, the launcher records it as failed and restarts the machine.
   If it fails, [inspect the failed stack's events](d618-account-setup.md#inspect-a-failed-stack).
   An unhandled Kubernetes command failure records its stage, journey phase,
   wait arguments, elapsed time, exit code or signal, exception and the last
   8,192 characters of stderr. Retried commands do not print terminal failures.
   A failed check also reads application pods and events on the Amazon target,
   keeping the last 16,384 characters of each. Keep this output private with the
   result; it may identify your machines. It preserves the existing time limits
   and does not establish why an earlier run failed.
   Both `start` and `observe` stop C with `--skip-os-shutdown`, bypassing guest
   shutdown to simulate pulling its plug. They still wait for EC2 to confirm C
   stopped before assisted replacement. This request does not establish stop latency.
   `start` repeats the real checks after EC2 confirms C stopped, then waits for scheduled deletion
   at 90 minutes, allowing five more minutes for deletion. A timeout reports
   `amazon.deletion_late`, requests deletion immediately and allows five minutes
   to confirm that cleanup, while keeping the run failed. On a caught failure,
   the log shows when the launcher requests early deletion and when the deletion wait succeeds.
   The launcher handles Ctrl-C and SIGTERM. A dropped SSH session that sends SIGHUP stops
   the launcher before it can request deletion. The stack relies on independent
   scheduled deletion at minute 145 in `measured-stops` or minute 90 in `start`.
   To stop early,
   use `node scripts/amazon-run.mjs stop d618-<run-uuid>`.
7. Confirm `aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION"`
   reports that the named stack no longer exists (or `DELETE_COMPLETE` when you use its retained stack ID), and inspect the bill before another run.
8. After success or failure, use the setup page’s [last-step key deletion](d618-account-setup.md#last-step-delete-tonights-access-key).
   The source IAM key does not expire automatically; remove it with the project owner’s setup console.

The owner closed D621 on the 27 November Stockholm rehearsal. The production layout in
Spain still needs its own qualification. See the
[Stockholm result and limits](launch-evidence.md#the-stockholm-machine-loss-rehearsal-passed-once).

The launcher sets up the Kubernetes API and etcd, the cluster's database, on all three machines.
Each machine uses the API on its own private address after it joins. The legacy fixture still
mounts its configuration over the network from A, so keep A running in `start` and `observe`.
Stopping C now also stops one API server and one etcd member. Run the setup checks with
`node --test deploy/kubernetes/bounded-amazon/bootstrap.test.mjs scripts/amazon-run.test.mjs`.
They use stand-ins for kubeadm, kubectl, SSH and AWS.
The [D621 machine-loss slice and run 9](superpowers/plans/2026-11-18-d621-stockholm-control-plane.md)
describe the preparations for testing the loss of A, B or C.


### Observe the same clients while C is stopped

To measure recovery without replacing the clients between journeys, use
`node scripts/amazon-run.mjs observe` in your owner-started session, with the
same private configuration and prerequisites above. It keeps the signed-in
session, venue process, staff certificate and routed peer through C's abrupt
stop and assisted replacement. The public-page browser check renews
its five-minute cookie before expiry. Local behavior checks run with
`node --test scripts/p1-observer.test.mjs scripts/kubernetes-git.test.mjs scripts/amazon-run.test.mjs scripts/test-cloud-integration.test.mjs scripts/kubernetes-check.test.mjs`;
these checks do not qualify a real Amazon repair.

The observer starts only with an hour remaining before scheduled deletion,
and limits baseline work, including target transfer, to 20 minutes so at least
40 minutes remain before the fault. It records
request failures, recovery times and longest gaps on A's clock, confirms at least
900 seconds after EC2 reports C stopped, and completes another genuine backup
verification before the existing withdrawal checks and cleanup. Stop and replacement
durations are separate launcher measurements. Keep the private JSON result and
bounded diagnostics; failure still requests deletion and confirms it.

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

To check PostgreSQL in the same three-node Kind setup, build the
[local Cloud image](test-cloud.md#build-and-transfer-an-image) and pass its
local image ID as `TEST_CLOUD_INTEGRATION_IMAGE`. Run
`node scripts/kubernetes-check.mjs --database-loss`. This starts three PostgreSQL
copies with separate local volumes. The command checks migration startup, a
synchronously acknowledged write through primary loss, refusal of a direct
write to the returning replica, and a new write during a standby outage.
During the primary outage, the command also checks whether the same account
process stays live and serves a database-backed readiness request within 90
seconds. It records the old database connection and the time to failure and
recovery. The disposable Linux rehearsal recorded a readiness HTTP 503 at
16.589 seconds and HTTP 200 at 65.168 seconds from the same account
process. PostgreSQL preserved the acknowledged row and refused a write to the
returning former primary.
Use the same Linux guest requirements as the control-plane check. The command
uses `curl` to fetch the pinned operator manifest from GitHub. Kind pulls the
pinned operator and PostgreSQL images from ghcr.io.

To exercise the Stockholm database setup on Kind, run
`TEST_KUBERNETES_STOCKHOLM_DATABASE=1 node --test scripts/kubernetes-data.test.mjs`
on the same Linux guest. This check uses the Stockholm bootstrap and operator
installer. PostgreSQL writes its data on the node where each copy runs. The
test checks that all three copies are ready and that each node has its own
bound volume and PostgreSQL data files. This check needs no Cloud image.

The bounded Stockholm launcher waits for the three control planes, the network
proxy rollout and the DNS rollout before starting PostgreSQL in the `d621-data`
namespace. The Kind rehearsal and the launcher put a CoreDNS replica on each
machine and verify that Kubernetes advertises each as preferred for workloads
on that machine. This lets survivors use their own replicas while Kubernetes
still advertises the stopped machine’s replica. If the local replica is
unavailable, the DNS Service can use replicas on other machines. The legacy
Stockholm journey still uses its own database and the network share on A. Switching that journey to the replicated database and checking machine loss
in Stockholm remain outside rehearsal steps.

Run `node scripts/kubernetes-check.mjs --storage-loss` in the Linux guest to
rehearse object storage loss independently of the Cloud services. The check builds
the pinned MinIO test image with Docker Buildx and serves it over private HTTPS.
It starts six peers, with two local volumes per machine. It reads and writes
encrypted bytes while the first machine is down and checks that multipart
completion refuses a missing part. After the machine returns, the rehearsal
waits for six online drives. It uses a dry run on a dedicated synthetic object
to check both serving peers can read both returned disks. It then requests one
bucket repair, checks both returned disks for the restored shards and compares
both objects through the returned machine. The drive wait, probes, repair and
checks share a 180-second deadline that starts once the node is Ready and its
identity and cluster membership checks pass. The JSON output reports outage and
repair times. This check uses curl with Signature V4. Running the bucket
repair as part of the Cloud services' consecutive-outage proof remains open for
run 9. With one DNS replica per machine, the disposable Linux storage check
measured 52.138 seconds for the stop leg and 33.018 seconds to confirm the
returned shards.

Run `TEST_KUBERNETES_STORAGE_IDENTITY=1 node --test scripts/kubernetes-storage-identity.test.mjs`
in the same x86-64 Linux guest to check temporary grants. The rehearsal uses the pinned
MinIO admin client and Cloud's real credential exchange. It checks object and method
permissions, then verifies that a surviving machine refuses the expired grant and issues
a fresh grant during the outage. After the stopped machine rejoins, it uses that fresh
grant to read the encrypted object. One renewal hit Cloud's ten-second deadline after
DNS placement was fixed. A traced Linux run renewed and read successfully. The identity
rehearsal prints the store's validation, credential save and peer reload timing for future
failures. Allow at least 15 minutes for the original grant to expire.

The bounded Stockholm launcher transfers the same test store image and waits
for all six peers after joining the three machines. It runs the store in
`d621-store` with disposable credentials. The legacy fixture keeps its existing
store. Use the production-mode Kind rehearsal below to exercise the Cloud
services against the replicated database and store while all three nodes are up.

### Rehearse an all-node cold restart in private Kind

Run `TEST_KUBERNETES_COLD_RESTART=1 node --test scripts/kubernetes-cold-restart.test.mjs`
on the same disposable Linux host. The check uses the pinned Kind, CloudNativePG
and PostgreSQL images. It needs no Cloud image. It stops all three nodes, probes
the original Kubernetes API address from the host, and requires the API outage
before starting the same containers at their original addresses. It then checks
fresh node heartbeats, the original etcd membership, and a marker on each
PostgreSQL disk. PostgreSQL must have both replicas streaming before it returns
the previously committed row and accepts and returns a fresh write. In the
disposable Linux run, Kubernetes recovered 16.134 seconds after the start
request. PostgreSQL returned the old row and the fresh write 41.072 seconds
later. The full Stockholm check still needs to run
from an outside host with the real service clients.

### Rehearse signup, pairing and backup on a healthy Kind cell

Use a disposable x86-64 Linux Docker host with the same Kind, kubectl and Buildx
versions as the storage rehearsal. Run as root in the disposable host so the
check can mount its private 1 GiB ext4 scratch filesystem for the verifier.
Set `TEST_CLOUD_INTEGRATION_IMAGE` to the
local Cloud image ID and `TEST_CLOUD_INTEGRATION_WAITRON_IMAGE` to the local
Waitron verifier image ID built with `node scripts/build-backup-verifier.mjs --amazon-test`.
This uses the shared test verifier pin in `deploy/backup-verifier/amazon-test-target.json`.

```sh
TEST_KUBERNETES_SERVICES=1 node --test scripts/kubernetes-services.test.mjs
```

The check migrates PostgreSQL over TLS before starting the existing Cloud
commands in production mode. Mail stays in the private authenticated inbox.
The journey uses a synthetic account and box, checks pairing and the stored
archive, then waits for the backup worker to admit a matching restore using the existing
test verifier and a policy pinned to the image in the disposable database. It
also checks that altered bytes cannot be published. The worker uses its
own Docker daemon and removes the isolated restore container. The restore
child's 1 GiB memory limit stays in place. The check prints the archive size
and scratch bound after it removes the Kind cluster, native client resources
and scratch filesystem it created.

Use the full-service baseline below to exercise Flux and the venue journey
from the private host. The measured outside rehearsal checks new work by
surviving workers, access to the stored backup and repair after each rejoin.
Multipart completion through consecutive outages remains a separate check.

If kube-proxy reports `too many open files` in a disposable Linux guest, check
`sysctl fs.inotify.max_user_instances`. The fault check needs room for file
watchers from all three nodes and the database workloads. Set the limit to 512
in the disposable guest when its current value is lower. See
[Kind's file-watcher guidance](https://kind.sigs.k8s.io/docs/user/known-issues/#pod-errors-due-to-too-many-open-files).

### Rehearse the outside network in disposable Linux

Use the same images and tools as the gateway rehearsal below, with WireGuard
tools and an iptables-backed Docker daemon on the disposable host. Run the
check as root inside the guest so it can configure the three Kind network
namespaces.

```sh
TEST_KUBERNETES_OUTSIDE_NETWORK=1 node --test --test-name-pattern='outside Kind network' scripts/kubernetes-remote.test.mjs
```

The test host uses `10.77.0.4` with a 1420-byte packet size cap. Each of the
three machines accepts TCP 3000 for the account, TCP 30900 for the store,
and TCP 30443 and UDP 31820 for the gateway from the test host. The host checks account and store HTTPS and tries the Kubernetes API
port. The test reads the firewall's drop counter to confirm the private API
request reached the filter. Flux fetches a synthetic
deployment through the host's read-only Git mirror on TCP 18000. The venue's
existing remote-access check sends signed staff and public HTTPS through the
relay, whose upstreams are the three private addresses.

### Rehearse the full service journey from outside the cell

Build the free rehearsal image from committed source with its recorded file modes. The outside relay runs as user 1000 and must be able to read its script.

Use the same pinned Cloud and Waitron images as the services rehearsal
and run on the disposable Linux host used for the outside networking check.

```sh
TEST_KUBERNETES_OUTSIDE_BASELINE=1 node --test scripts/kubernetes-services.test.mjs
```

One venue signs up, pairs, reaches signed staff and public HTTPS, uploads
an encrypted backup and completes an isolated restore. Flux applies the
remote publication Deployment from the test host's read-only Git mirror.
The private relay gives the outside venue stable account and storage addresses.
The host's WireGuard filter admits replies and opens TCP ports 18000 for Git
and 1025 for SMTP to the three machines. Their email workers send to one test
inbox on the launch host, where Mailpit requires TLS and authentication.
The observer reads it through an authenticated loopback API, so mail already
delivered stays available when a cell machine stops. The verifier can start on
any of the three machines using prepared, bounded scratch space.

Set `TEST_KUBERNETES_OUTSIDE_SERVICE_STOPS=1` as well to stop and restart each
Kind machine for at least six minutes during the same journey. The test keeps the same
account session, venue and tunnel. It records which machine holds each role
before the stop, then measures account and HTTPS recovery within 90 seconds,
backup recovery within 300 seconds, and Git revision and drift repair within
180 seconds. The test saves a Mailpit message ID before each stop and reads that
message while the machine is down. A sign-in can finish a challenge issued
before the stop. Its confirmation events record the Message-ID and the
authenticated sender. The signup probe requests a fresh email after the stop,
uses its link to complete signup, and checks that a surviving machine sent it.
Read the longest probe gaps alongside the times when signup completes,
the publication worker completes new work and backup verification finishes.
The publication check starts after Git finishes
rolling that worker, and its time is measured from the start of the stop.
Before the next stop, the run checks for one writable PostgreSQL primary and
six online drives through both returning store peers. On Kind, the metrics
reads and bucket repair use the returning machine's private Docker bridge
address. The rehearsal certificate covers that address as well as the WireGuard
address. Each peer must also read all six drives for a small synthetic object
within the 180-second rejoin deadline. The run fails if any reported object
shard still needs repair after three attempts.

For the three 15-minute Task 12 stops, build the Cloud image from the selected
clean checkout and use the same pinned Waitron image. From the checkout root,
record the commit, tree and SHA-256 of the committed Cloud source archive.

```sh
CLOUD_HEAD=$(git rev-parse HEAD)
CLOUD_TREE=$(git rev-parse "${CLOUD_HEAD}^{tree}")
ARCHIVE_SHA256=$(set -o pipefail; git -c tar.umask=0022 archive --format=tar "$CLOUD_HEAD" |
  sha256sum | cut -d ' ' -f 1)

TEST_CLOUD_TASK12_HEAD="$CLOUD_HEAD" \
TEST_CLOUD_TASK12_TREE="$CLOUD_TREE" \
TEST_CLOUD_TASK12_ARCHIVE_SHA256="$ARCHIVE_SHA256" \
  node scripts/kubernetes-check.mjs --outside-baseline --task12 > "$RECEIPT_FILE"
```

Set `RECEIPT_FILE` to a path outside the checkout so it stays clean. Kind uses
the Cloud image ID you supply. Keep the build and import record that ties that
ID to the checked source archive alongside the receipt. The writer stop interrupts a backup verifier holding a live claim. The rehearsal reads
that claim from the surviving database and records the replacement's restore
of the same point after the six-minute lease expires. Its result is separate
from the two fresh backup checks during the hold.

Kind waits for systemd before restoring WireGuard so the startup script has
finished restoring packet rules. After each repair, look for the five-second
`Store WireGuard sample` in the log. A failed sample records the returning
machine's packet filter and route to the host, then the run continues. The
Stockholm repair still checks both peers and repairs through WireGuard.

When the Waitron image supports signed backup uploads, set
`TEST_CLOUD_INTEGRATION_REQUIRE_SIGNED_UPLOAD=1` with the machine-stop check.
The venue records the reply status and upload method without saving the signed
address. When a stop takes the PostgreSQL primary offline, the check requires
a signed address on the first fresh reservation and refuses storage-session
replies and HTTP 503 responses during that stop.

After a healthy rejoin, the local test waits if its hourly sign-up allowance
has fewer than six email requests left. The rehearsal sets this allowance to
20 requests per hour to cover two setup accounts and three recovery windows
with up to six attempts each.
That pause happens before the 90-second recovery clock starts. The local
machine-stop test has a 54-minute timeout. The guest's separate deadline
also covers setup. It defaults to 55 minutes and can be set up to 65 minutes
when you start a [manual test turn](../deploy/disposable-tests/README.md#request-a-longer-manual-turn).

Before writing the database witness row, the outside rehearsal waits up to
180 seconds for the database controller to report three ready copies and
for the named primary to report it is out of recovery. Read the
`D621 restart readiness` line for the first reported count, the final
observation and the most recent command error, if any. If the wait expires
or is cancelled before it starts the write, it reports
`cold_restart.initial_primary`. On Amazon the wait also observes the
all-machine stop cutoff. Long signup pauses and this wait can push the local
job past the guest limit before the test’s own timeout.

Before the same journey stops all three machines, look in the rehearsal log
for `D621 all-machine stop inventory`. It records which machine holds the
database primary, database operator, gateway and Flux controllers. If the
lookup fails or reaches its 30-second limit, the log reports that placement is
unavailable. The `reason` field gives the command's error code, termination
signal or error type when available. The rehearsal continues. The completed
receipt includes the placement when the lookup succeeds.

Fresh account, store, staff and public requests must fail at the network while
the host can still confirm the machines are off. Restart the same machines and
check the saved inbox message by ID, the retained PostgreSQL row and a new
write, one writable primary and ready storage. The same venue
process, session and tunnel must recover its signed routes and last verified
backup, then publish a different capture and complete an isolated restore.
The receipt shows API, data and client recovery times separately.

For a separately authorised Amazon baseline, run `node scripts/amazon-run.mjs baseline`
with the private `D618_CONFIG` on the test host. The launcher selects a healthy
control plane over SSH for Kubernetes commands and verifier image import.
All three machines keep running until scheduled deletion in `baseline`.
The `measured-stops` mode runs the individual Stockholm stops with 15-minute
holds. Before creating a stack, it reads the launch host’s public IPv4 over
HTTPS and requires it to match the single `operatorCidr` address in `D618_CONFIG`.
The [dry run in step 6](#one-owner-started-amazon-experiment) makes the same check.
The observer keeps the hourly signup request allowance and counts signup
requests and completions together against eight attempts per 15 minutes.
It checks for room before each stop and records the HTTP outcomes.
After email delivery, signup retries reuse the same one-use link to preserve the
daily account allowance. The receipt records success only after the completion response.
If the reply goes missing and the retry finds the link unavailable, look for
`integration.fault_signup_unacknowledged` in stderr.
Each 15-minute hold schedules a second fresh restore at seven and a half minutes,
then reads the retained backup again near the end. The next stop can begin after
the returning machine passes its health checks.
Before each stop, including the full restart, the rehearsal sends one
activity request on the original account session and records the deadline in
the receipt. Recovery checks read that same session without renewing it. If a read
receives a temporary 503 with time left to honor `Retry-After`, it tries once more
within the same five seconds and checks that the session expiry stays the same.
The scheduled sample retains the individual HTTP attempts and their times.
Look for `D621 session probe` in stderr for failed or retried checks.
Each line gives the time, elapsed milliseconds, last known session deadline,
HTTP status when available, and any recognized public error code or transport error.
Retried checks also show the first status and the server's `Retry-After` value.
The account proxy names its Kubernetes node when it sends response headers.
The node is reported as unknown if no valid header arrives. An early
`AbortError` can occur when the observer ends the stop for another reason
or the rehearsal is cancelled. The observer can also abort the request
at its five-second deadline. Read its final error alongside the trace.
Compare the request time with the timestamped `remote.relay_account_target`
lines printed during relay cleanup. The relay records its first result and later
target changes. It selects a target after a TLS handshake completes. Each client
still verifies its own TLS connection. A null target means the relay found no
reachable node that finished the handshake. If you see
`D621 relay account target trace unavailable`, the target history is missing.
The launcher refreshes the outside peer’s route after each
restart and reports how long control plane selection took. It then restarts
the same three Stockholm instances, checks their boot IDs, volumes and
scratch mounts, and refreshes the outside routes to their new addresses.
The 150-minute budget reserves
the final 20 minutes before deletion for this step. Ordinary commands end at
minute 143, scheduled deletion is at 145, and confirmation has five minutes.
Cleanup commands can still run after the ordinary command deadline. Before starting a paid rehearsal, follow the gates in
the [run 9 decision](superpowers/plans/2026-11-18-d621-run9-qualification.md).

### Check a saved Task 12 rehearsal result

You can check a saved Kind or Stockholm receipt offline. Supply the Cloud commit
and tree, Waitron image ID, and rehearsal archive SHA-256 from the candidate you
intended to run. Using independently recorded values lets the checker detect a
receipt from a different candidate.

```sh
node scripts/kubernetes-receipt.mjs receipt.json \
  --head "$CLOUD_HEAD" --tree "$CLOUD_TREE" \
  --waitron-image "$WAITRON_IMAGE_ID" --archive-sha256 "$ARCHIVE_SHA256"
```

A complete receipt prints `PASS Kubernetes receipt`. A refusal names the first
failed check and exits with status 1. The Task 12 launchers write the receipt
after their owned cleanup checks finish. If final Stockholm image removal
fails, the launcher saves the measurements and lists the remaining image in
the receipt, then exits with status 1. Earlier runs without source, machine
identity and cleanup evidence are refused.

### Rehearse a gateway handover on a private Kind cell

Use the same disposable Linux host and pinned images as the services rehearsal.
Include HAProxy, iproute2, iptables and WireGuard tools in the Cloud image.

```sh
TEST_KUBERNETES_REMOTE=1 node --test scripts/kubernetes-remote.test.mjs
```

The check signs up and pairs one synthetic venue over HTTPS. Its peer uses
the rehearsal certificate authority for staff and public HTTPS through the
elected gateway. The publication worker saves signed routes and the public
certificate and signing request in the same Kubernetes Secret.

The check first pauses the active gateway's lease renewal. The watchdog must
remove the old WireGuard interface. The same venue peer has 90 seconds to
complete a new handshake and serve verified HTTPS through a standby. The
fixture sends one packet from the venue every five seconds during handover.
It records what the old public cookie returns. If the gateway challenges it
again, the fixture solves the challenge and verifies the same response and
certificate within the same 90 seconds. Then the first worker replaces the
public certificate on the same route, with up to 180 seconds for all three
gateways to receive it.

The check starts a second publication worker on a different machine. Both
workers stay off the account machine so it can accept the owner's revocation.
The check also keeps the database primary on a remaining machine to measure
publication separately from database failover. During the stop, both survivors
must complete ten lookups, including one missing name, and open verified
PostgreSQL connections. The check
requires Kubernetes to still list the stopped machine’s DNS replica as ready
before and after those probes. In the same 90-second window, the surviving
worker must complete a new certificate job with the same certificate and
signing request, then publish a newer signed route
manifest without the revoked venue. After the machine rejoins, the check makes
sure all three gateways received the withdrawal, the peer is gone and both HTTPS
routes refuse the venue. It allows 180 seconds from revocation for those results.

In the earlier 20 November disposable Linux run with two DNS replicas, the
first inspection succeeded after 40.015 seconds across connection attempts.
Kubernetes withdrew the stopped DNS replica after 51.613 seconds. The surviving worker reused the certificate
and signing request and published signed sequence 4, up from 3, 985 ms after
revocation. All three gateways received the withdrawal, and both routes refused
the venue 45.240 seconds after revocation.

With one DNS replica per machine, both survivors finished their lookups within
5 ms and opened verified PostgreSQL connections in 17 ms and 16 ms. Kubernetes
still listed the stopped replica as ready after the probes. The job inspection
took 406 ms and the surviving worker signed the withdrawal in 886 ms. The stop
leg took 13.821 seconds in disposable Linux.

An idle synthetic box missed the 90-second deadline. With periodic traffic
from the fixture, the same peer restored both routes in 21.841 seconds.
Keep the idle-box check open when reading the [reconnection measurements](gateway-reconnection-measurements.md#idle-venue-limit-in-private-kind).

To rehearse losing the active gateway's Kind machine with the real Waitron
companion, build `deploy/tunnel/Dockerfile` from Waitron revision
`42e453075c48508a63252caeb86b4a78ff5e249b` in the disposable guest. Set
`TEST_CLOUD_INTEGRATION_WAITRON_TUNNEL_IMAGE` to the resulting `sha256:` image
ID and keep the separate Cloud and venue image pins from the services rehearsal.

```sh
TEST_KUBERNETES_REMOTE_MACHINE_LOSS=1 node --test scripts/kubernetes-remote.test.mjs
```

With the companion image set, the venue uses the companion's own traffic and
checks that the original container, tunnel interface and peer key survive.
Clear the companion image variable to run the fixture control, which sends
a marked ping every five seconds. The Cloud image's `ping` must support
`-n -I <interface> -c 1 -W 1`. The fixture checks those flags on loopback
before it starts the measured stops.
Both paths keep the account machine up. HTTPS and WireGuard go through
one private relay address. The relay resolves all three node names and
checks their TCP paths to the gateway Service. The socket test exercises
a changed backend address and a switch to another node. The Kind test
measures when Kubernetes withdraws the old endpoint, when WireGuard
handshakes and when staff and public HTTPS respond. If the public cookie gets
403, the probe records it and completes a new challenge within the same
90 seconds from the stop request. The restored machine must return with its
original identity. The former gateway must no longer hold the Lease and
must have neither the tunnel interface nor a readiness marker. With one DNS
replica per machine, the disposable Linux run restored staff HTTPS in 51.889
seconds. The public cookie received 403, then a new challenge restored public
HTTPS in 51.977 seconds. The former gateway rejoined as a standby.

You can also run `node scripts/kubernetes-check.mjs --remote --stop-gateway-node`
with the same image pins.

Use the outside rehearsal to check a stopped Stockholm machine and changes
to its private address, with the outside TCP and UDP listener and shared ingress.

The opt-in three-node local reproducer is not a qualified check; no further full
local run is planned. It uses `node scripts/kubernetes-check.mjs --observer-worker-loss`.
Use the same pinned Cloud and Waitron image variables as the other local checks,
Kind 0.31.0 and kubectl 1.34.3. Allow 10 GiB of Docker memory and 30 GiB of disk.
The corresponding opt-in assertion is
`TEST_KUBERNETES_OBSERVER_LOSS=1 node --test --test-name-pattern='same signed-in clients' scripts/kubernetes-worker-loss.test.mjs`.
This local check kills worker2 and retains the same clients. Full local P1
qualification has **not passed**: the last run failed at the paid-remote fixture
with HTTP 500 after worker replacement. On 14 November the owner chose to stop
full local runs and move the remaining checks to the owner-started Amazon
session (decision relayed by the watcher at 21:03). Amazon now requests C's stop
without guest shutdown; the observer's 90-second bound is unchanged. A local
result does not qualify Amazon timing.

The local replay regression, `node --test deploy/test-cloud/integration-paid-remote-replay.test.mjs`,
fails on the synthetic server's 401 against fixture revision `4fbb31cd6`;
it passes with refreshed authentication. The fixture now re-signs
the saved operation with current authentication; production expiry stays unchanged.
This fits the local HTTP 500 by source inference, not a recovered inner error.

Storage has an 800 MiB limit. The failed 14 November local run recorded a peak
of 544,772,096 bytes (519.54 MiB), with no storage restart or memory events in
213 samples under the 1 GiB trial limit. Peak plus 50% is 779.30 MiB, rounded
up to 800 MiB. This sizes the next experiment; it does not qualify the complete
run or production capacity. The private measurement is retained in Lane G's
`receipts/d621/build/memory-cell-20261114/memory.jsonl`. Check the configured
limit with `node -e 'const m=JSON.parse(require("node:fs").readFileSync("deploy/kubernetes/local-checks.yaml")); console.log(m.items.find(i=>i.metadata.name==="cloud").spec.containers.find(c=>c.name==="storage").resources.limits.memory)'`;
it prints `800Mi`.

The manifest worker reports ready only after its test cell is committed, so
remote provisioning cannot race that startup transaction. You can check the
held-transaction case with `node scripts/test-postgres.mjs exec node --test --test-name-pattern='manifest readiness' deploy/test-cloud/remote-runtime.test.mjs`.

Amazon `observe` now prepares checksum-verified Flux 2.8.0 controllers before
creating machines. The builder also needs kubectl 1.34.3. It renders JSON locally,
adds the two pinned x86 images to the offline archive, and checks their imported
image identities. The existing `start` mode and ARM Kind observer stay unchanged;
the latter still reports reconciliation as unavailable.

Only the manifest worker Deployment is managed from Git. A private mirror on A
serves generated, signed-off rehearsal commits; it accepts no network pushes.
Its template fields belong to Flux, while direct worker scaling stays outside
that inventory. While C is off, the observer measures a Git revision, deliberate
template drift, refetch after source-controller replacement, and rejection of an
invalid render with the last working workload retained. Each operation has the
existing 180-second bound and runs beside the retained client probes. The
`p1.reconciliation` result records timings and applied/attempted revisions;
an unexpected failure refuses the run and retains bounded diagnostics.
Rejection before apply does not prove rollback of an unhealthy applied release.

The 27 November Stockholm rehearsal passed the measured release revision on all three
single-machine stops. The production layout in Spain still needs its own service and
machine-loss checks. See the
[Stockholm result and limits](launch-evidence.md#the-stockholm-machine-loss-rehearsal-passed-once)
and the [repair plan](superpowers/plans/2026-11-16-d621-flux-repair.md).
