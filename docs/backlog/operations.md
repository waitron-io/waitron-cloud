# Operations

Built locally: the [operations status command](../operations-status.md), the
[one-stack deployment](../local-deployment.md), the [database recovery drill](../database-recovery.md) and
the [schema upgrade rehearsal](../local-deployment.md#rehearse-a-schema-changing-upgrade).

**Open:**

- Production deployment, provider selection, public ingress, secret
  custody, provider-native database recovery, automated failover,
  realistic recovery objectives and provider-specific recovery across incompatible schemas.
- Historical binaries require the current deployment gate; no online upgrade,
  downgrade migration, post-backup-write recovery or production traffic switch is proved.
- Customer and operator portals, audit, budgets,
  quotas, staged releases, maintenance and recovery controls remain broader work.

**Requirement.** Customer portal login and account recovery must work when the venue server is
unavailable, so customers can manage services and recovery independently.

## Provider integration

Storage, compute, email, notifications, jobs, keys and
telemetry, with AWS and Google implementations where needed. The local SeaweedFS contract
and the [Stockholm AWS sandbox rehearsal](../aws-storage-rehearsal.md) pass. New S3 buckets need
explicit SSE-C enablement for the existing stream format. Before enabling live copies, prove that Waitron
renews temporary credentials and resumes the same copy after an ordinary restart. Repeat the deployment
qualification in Spain and separately for Google; production custody, credential
delivery and renewal, web identity, the recovery journey, retention, monitoring and activation
remain open. The Stockholm rehearsal makes no claim about Spain or a production deployment. The
[MinIO prototype results](https://github.com/clintongormley/waitron/blob/830cf71fe854c7aa0b0d8c95078d3fe49ca05a10/docs/research/2026-09-16-sqlite-failover-prototype.md)
are historical evidence.
