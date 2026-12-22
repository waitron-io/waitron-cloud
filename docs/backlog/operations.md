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
