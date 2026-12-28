mock_provider "aws" {
  alias = "global"
  mock_data "aws_caller_identity" { defaults = { account_id = "222222222222" } }
  mock_data "aws_region" { defaults = { region = "eu-central-1" } }
  mock_resource "aws_iam_openid_connect_provider" { defaults = { arn = "arn:aws:iam::222222222222:oidc-provider/oidc.eks.eu-central-1.amazonaws.com/id/0123456789ABCDEF0123456789ABCDEF" } }
}
mock_provider "aws" {
  mock_data "aws_caller_identity" { defaults = { account_id = "333333333333" } }
  mock_data "aws_region" { defaults = { region = "eu-south-2" } }
  mock_resource "aws_iam_openid_connect_provider" { defaults = { arn = "arn:aws:iam::333333333333:oidc-provider/oidc.eks.eu-south-2.amazonaws.com/id/0123456789ABCDEF0123456789ABCDEF" } }
}
variables {
  scope = "es"

  oidc_issuer       = "https://oidc.eks.eu-south-2.amazonaws.com/id/0123456789ABCDEF0123456789ABCDEF"
  namespace         = "waitron-cloud-es"
  cell_name         = "a"
  role_names        = { "api" = "api", "portal" = "portal", "registration-worker" = "registration-worker", "backup-worker" = "backup-worker", "backup-verifier" = "backup-verifier", "remote-gateway" = "remote-gateway", "remote-reconciler" = "remote-reconciler", "monitor-worker" = "monitor-worker" }
  recovery_role_arn = "arn:aws:iam::333333333333:role/waitron-es-recovery"
  prefixes          = { stream = "streams/", snapshot = "snapshots/" }

  custody_refs  = { kms = { storage = "arn:aws:kms:eu-south-2:333333333333:key/44444444-4444-4444-4444-444444444444", database = "arn:aws:kms:eu-south-2:333333333333:key/66666666-6666-6666-6666-666666666666", secrets = "arn:aws:kms:eu-south-2:333333333333:key/77777777-7777-7777-7777-777777777777", logs = "arn:aws:kms:eu-south-2:333333333333:key/88888888-8888-8888-8888-888888888888" }, backup_kms = { storage = "arn:aws:kms:eu-west-3:333333333333:key/55555555-5555-5555-5555-555555555555", database = "arn:aws:kms:eu-west-3:333333333333:key/66666666-6666-6666-6666-666666666666", secrets = "arn:aws:kms:eu-west-3:333333333333:key/77777777-7777-7777-7777-777777777777", logs = "arn:aws:kms:eu-west-3:333333333333:key/88888888-8888-8888-8888-888888888888" }, secrets = { "backup-master-key" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/backup-master-key-ABCDEF", "email-key-ring" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/email-key-ring-ABCDEF", "gateway-signing" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/gateway-signing-ABCDEF", "wireguard" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/wireguard-ABCDEF", "installation-signing" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/installation-signing-ABCDEF" }, backup_secret_refs = { "backup-master-key" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/backup-master-key-ABCDEF", "email-key-ring" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/email-key-ring-ABCDEF", "gateway-signing" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/gateway-signing-ABCDEF", "wireguard" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/wireguard-ABCDEF", "installation-signing" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/installation-signing-ABCDEF" }, replication_role_arn = "arn:aws:iam::333333333333:role/waitron-es-storage-replication" }
  storage_refs  = { stream_bucket = "waitron-es-stream-333333333333-eu-south-2", snapshot_bucket = "waitron-es-snapshot-333333333333-eu-south-2", backup_buckets = { stream = "waitron-es-stream-333333333333-eu-west-3", snapshot = "waitron-es-snapshot-333333333333-eu-west-3" }, kms_key_refs = { primary = "arn:aws:kms:eu-south-2:333333333333:key/44444444-4444-4444-4444-444444444444", backup = "arn:aws:kms:eu-west-3:333333333333:key/55555555-5555-5555-5555-555555555555" } }
  database_refs = { endpoint = "waitron-es.synthetic.invalid", port = 5432, name = "cloud_es", admin_secret_ref = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:admin-ABCDEF", kms_key_ref = "arn:aws:kms:eu-south-2:333333333333:key/66666666-6666-6666-6666-666666666666", backup_ref = "arn:aws:rds:eu-west-3:333333333333:auto-backup:synthetic" }
}
run "exact_oidc_audience_and_subject" {
  command = plan
  assert {
    condition     = aws_iam_openid_connect_provider.cell.url == "https://oidc.eks.eu-south-2.amazonaws.com/id/0123456789ABCDEF0123456789ABCDEF" && length(aws_iam_role.workload) == 8 && aws_iam_openid_connect_provider.cell.client_id_list == toset(["sts.amazonaws.com"]) && alltrue([for role, resource in aws_iam_role.workload : jsondecode(resource.assume_role_policy).Statement == [{ Effect = "Allow", Action = "sts:AssumeRoleWithWebIdentity", Principal = { Federated = aws_iam_openid_connect_provider.cell.arn }, Condition = { StringEquals = { ("${trimprefix(var.oidc_issuer, "https://")}:aud") = "sts.amazonaws.com", ("${trimprefix(var.oidc_issuer, "https://")}:sub") = "system:serviceaccount:waitron-cloud-es:${role}" } } }]])
    error_message = "EXACT_OIDC: all eight roles require the exact cell provider, audience and service account"
  }
}
run "country_cannot_read_global" {
  command = plan
  assert {
    condition     = length(aws_iam_role_policy.runtime) == 7 && alltrue([for policy in values(aws_iam_role_policy.runtime) : alltrue([for statement in jsondecode(policy.policy).Statement : !strcontains(jsonencode(statement), "waitron-global") && !strcontains(jsonencode(statement), var.database_refs.admin_secret_ref) && !strcontains(jsonencode(statement), "iam:") && !strcontains(jsonencode(statement), "sts:")])])
    error_message = "RUNTIME_SCOPE: runtime policies cannot read global/admin secrets, change IAM or assume another role"
  }
}
run "rejects_broad_subject_or_principal" {
  command = plan
  variables {
    role_names = { api = "*" }
  }
  expect_failures = [var.role_names]
}
run "rejects_cross_namespace" {
  command = plan
  variables {
    namespace = "../global"
  }
  expect_failures = [var.namespace]
}
run "rejects_unknown_role" {
  command = plan
  variables {
    role_names = { administrator = "administrator" }
  }
  expect_failures = [var.role_names]
}
run "rejects_foreign_issuer" {
  command = plan
  variables {
    oidc_issuer = "https://oidc.eks.eu-central-1.amazonaws.com/id/0123456789ABCDEF0123456789ABCDEF"
  }
  expect_failures = [var.oidc_issuer]
}
run "rejects_wildcard_prefix" {
  command = plan
  variables {
    prefixes = { stream = "*", snapshot = "snapshots/" }
  }
  expect_failures = [var.prefixes]
}
run "rejects_cross_country_prefix" {
  command = plan
  variables {
    prefixes = { stream = "fr/streams/", snapshot = "snapshots/" }
  }
  expect_failures = [var.prefixes]
}
run "rejects_foreign_recovery" {
  command = plan
  variables {
    recovery_role_arn = "arn:aws:iam::222222222222:role/waitron-es-recovery"
  }
  expect_failures = [output.workload_roles]
}
run "rejects_wildcard_cell" {
  command = plan
  variables {
    cell_name = "*"
  }
  expect_failures = [var.cell_name]
}
run "no_broad_allow_permissions" {
  command = plan
  assert {
    condition     = alltrue([for policy in values(aws_iam_role_policy.runtime) : alltrue([for statement in jsondecode(policy.policy).Statement : alltrue([for action in flatten([statement.Action]) : !strcontains(action, "*") && !startswith(action, "iam:") && !startswith(action, "sts:") && !strcontains(action, "DeleteKey") && !strcontains(action, "PutKeyPolicy")]) && alltrue([for ref in flatten([statement.Resource]) : ref != "*" && (can(regex("^arn:aws:(kms|secretsmanager):[a-z0-9-]+:333333333333:", ref)) || can(regex("^arn:aws:s3:::waitron-es-(stream|snapshot)-333333333333-(eu-south-2|eu-west-3)(/(streams|snapshots)/[*])?$", ref)) || ref == "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/incoming/*")])])])
    error_message = "NO_BROAD_ALLOWS: policies must keep exact actions and account/region/store/prefix boundaries"
  }
}
run "runtime_secret_least_privilege" {
  command = plan
  assert {
    condition     = alltrue([for role, purposes in { api = ["email-key-ring", "installation-signing", "gateway-signing", "backup-master-key"], registration-worker = ["email-key-ring", "installation-signing"], backup-worker = ["backup-master-key"], backup-verifier = ["backup-master-key"], remote-gateway = ["gateway-signing", "wireguard"], remote-reconciler = ["gateway-signing"], monitor-worker = ["email-key-ring"] } : try(one([for st in jsondecode(aws_iam_role_policy.runtime[role].policy).Statement : st if st.Sid == "ReadApplicationSecrets"]) == { Sid = "ReadApplicationSecrets", Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = [for purpose in purposes : var.custody_refs.secrets[purpose]] } && one([for st in jsondecode(aws_iam_role_policy.runtime[role].policy).Statement : st if st.Sid == "DecryptApplicationSecrets"]) == { Sid = "DecryptApplicationSecrets", Effect = "Allow", Action = ["kms:Decrypt"], Resource = var.custody_refs.kms.secrets, Condition = { StringEquals = { "kms:ViaService" = "secretsmanager.eu-south-2.amazonaws.com", "kms:EncryptionContext:SecretARN" = [for purpose in purposes : var.custody_refs.secrets[purpose]] } } } && length(jsondecode(aws_iam_role_policy.runtime[role].policy).Statement) == lookup({ api = 8, "backup-worker" = 10, "backup-verifier" = 4 }, role, 2), false)])
    error_message = "RUNTIME_SECRETS: each service can read only its named secret purposes through the primary regional key"
  }
}
run "snapshot_worker_and_verifier_permissions" {
  command = plan
  assert {
    condition = try(alltrue([for role, expected in {
      "backup-worker" = [for st in [
        { Sid = "SnapshotObjects", Effect = "Allow", Action = ["s3:GetObject", "s3:GetObjectVersion"], Resource = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/snapshots/*" },
        { Sid = "SnapshotEncryption", Effect = "Allow", Action = ["kms:Decrypt"], Resource = "arn:aws:kms:eu-south-2:333333333333:key/44444444-4444-4444-4444-444444444444", Condition = { StringEquals = { "kms:ViaService" = "s3.eu-south-2.amazonaws.com" }, StringLike = { "kms:EncryptionContext:aws:s3:arn" = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/snapshots/*" } } },
        { Sid = "CreateMonth", Effect = "Allow", Action = ["s3:PutObject"], Resource = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-west-3/snapshots/*", Condition = { StringEquals = { "s3:if-none-match" = "*" }, StringLike = { "s3:x-amz-copy-source" = "waitron-es-snapshot-333333333333-eu-south-2/snapshots/*" } } },
        { Sid = "ReadMonth", Effect = "Allow", Action = ["s3:GetObject"], Resource = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-west-3/snapshots/*" },
        { Sid = "MonthEncryption", Effect = "Allow", Action = ["kms:GenerateDataKey", "kms:Decrypt"], Resource = "arn:aws:kms:eu-west-3:333333333333:key/55555555-5555-5555-5555-555555555555", Condition = { StringEquals = { "kms:ViaService" = "s3.eu-west-3.amazonaws.com" }, StringLike = { "kms:EncryptionContext:aws:s3:arn" = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-west-3/snapshots/*" } } },
        { Sid = "ListStoredVersions", Effect = "Allow", Action = ["s3:ListBucketVersions"], Resource = ["arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2", "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-west-3"], Condition = { StringLike = { "s3:prefix" = ["snapshots/*", "incoming/*"] } } },
        { Sid = "ReadCopyRule", Effect = "Allow", Action = ["s3:GetReplicationConfiguration"], Resource = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2" },
        { Sid = "DestroyVersions", Effect = "Allow", Action = ["s3:DeleteObjectVersion"], Resource = ["arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/snapshots/*", "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/incoming/*", "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-west-3/snapshots/*"] },
      ] : jsonencode(st)]
      "backup-verifier" = [for st in [
        { Sid = "SnapshotObjects", Effect = "Allow", Action = ["s3:GetObject"], Resource = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/snapshots/*" },
        { Sid = "SnapshotEncryption", Effect = "Allow", Action = ["kms:Decrypt"], Resource = "arn:aws:kms:eu-south-2:333333333333:key/44444444-4444-4444-4444-444444444444", Condition = { StringEquals = { "kms:ViaService" = "s3.eu-south-2.amazonaws.com" }, StringLike = { "kms:EncryptionContext:aws:s3:arn" = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/snapshots/*" } } },
      ] : jsonencode(st)]
    } : [for st in jsondecode(aws_iam_role_policy.runtime[role].policy).Statement : jsonencode(st) if !contains(["ReadApplicationSecrets", "DecryptApplicationSecrets"], st.Sid)] == expected]), false)
    error_message = "SNAPSHOT_ROLES: only the worker destroys named versions, in both snapshot stores, and it can copy snapshots to new Paris names only; the verifier is read-only under snapshots/"
  }
}
# packages/backups/test/amazon-rights.test.ts reads the two lists below as text.
run "account_server_and_restore_role" {
  command = plan
  assert {
    condition = try([for st in jsondecode(aws_iam_role_policy.runtime["api"].policy).Statement : jsonencode(st) if !contains(["ReadApplicationSecrets", "DecryptApplicationSecrets"], st.Sid)] == [for st in [
      { Sid = "StoreNewFiles", Effect = "Allow", Action = ["s3:PutObject"], Resource = ["arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/snapshots/*", "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/incoming/*"], Condition = { Null = { "s3:if-none-match" = "false" } } },
      { Sid = "MarkDaily", Effect = "Allow", Action = ["s3:PutObjectTagging"], Resource = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/snapshots/*", Condition = { StringEquals = { "s3:RequestObjectTag/schedule" = "daily" }, "ForAllValues:StringEquals" = { "s3:RequestObjectTagKeys" = ["schedule"] } } },
      { Sid = "ReadFiles", Effect = "Allow", Action = ["s3:GetObject"], Resource = ["arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/snapshots/*", "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/incoming/*"] },
      { Sid = "ListSnapshots", Effect = "Allow", Action = ["s3:ListBucket"], Resource = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2", Condition = { StringLike = { "s3:prefix" = "snapshots/*" } } },
      { Sid = "HideUploads", Effect = "Allow", Action = ["s3:DeleteObject"], Resource = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/incoming/*" },
      { Sid = "FileEncryption", Effect = "Allow", Action = ["kms:GenerateDataKey", "kms:Decrypt"], Resource = "arn:aws:kms:eu-south-2:333333333333:key/44444444-4444-4444-4444-444444444444", Condition = { StringEquals = { "kms:ViaService" = "s3.eu-south-2.amazonaws.com" }, StringLike = { "kms:EncryptionContext:aws:s3:arn" = ["arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/snapshots/*", "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/incoming/*"] } } },
    ] : jsonencode(st)], false)
    error_message = "ACCOUNT_SERVER: the account server stores only new files, reads them and hides uploads; it destroys nothing"
  }
  assert {
    condition = try(aws_iam_role.restore["restore"].name == "waitron-es-a-restore" && aws_iam_role.restore["restore"].max_session_duration == 3600 && jsondecode(aws_iam_role.restore["restore"].assume_role_policy).Statement == [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { AWS = "arn:aws:iam::333333333333:role/waitron-es-a-api" } }] && [for st in jsondecode(aws_iam_role_policy.restore["restore"].policy).Statement : jsonencode(st)] == [for st in [
      { Sid = "SnapshotObjects", Effect = "Allow", Action = ["s3:GetObject"], Resource = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/snapshots/*" },
      { Sid = "SnapshotEncryption", Effect = "Allow", Action = ["kms:Decrypt"], Resource = "arn:aws:kms:eu-south-2:333333333333:key/44444444-4444-4444-4444-444444444444", Condition = { StringEquals = { "kms:ViaService" = "s3.eu-south-2.amazonaws.com" }, StringLike = { "kms:EncryptionContext:aws:s3:arn" = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-south-2/snapshots/*" } } },
      { Sid = "ReadMonth", Effect = "Allow", Action = ["s3:GetObject"], Resource = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-west-3/snapshots/*" },
      { Sid = "MonthEncryption", Effect = "Allow", Action = ["kms:Decrypt"], Resource = "arn:aws:kms:eu-west-3:333333333333:key/55555555-5555-5555-5555-555555555555", Condition = { StringEquals = { "kms:ViaService" = "s3.eu-west-3.amazonaws.com" }, StringLike = { "kms:EncryptionContext:aws:s3:arn" = "arn:aws:s3:::waitron-es-snapshot-333333333333-eu-west-3/snapshots/*" } } },
    ] : jsonencode(st)], false)
    error_message = "RESTORE_ROLE: only this cell's account server may take the role, and it only reads finished copies"
  }
}
run "rejects_cross_country_secret" {
  command = plan
  variables {
    custody_refs = { kms = { storage = "arn:aws:kms:eu-south-2:333333333333:key/44444444-4444-4444-4444-444444444444", database = "arn:aws:kms:eu-south-2:333333333333:key/66666666-6666-6666-6666-666666666666", secrets = "arn:aws:kms:eu-south-2:333333333333:key/77777777-7777-7777-7777-777777777777", logs = "arn:aws:kms:eu-south-2:333333333333:key/88888888-8888-8888-8888-888888888888" }, backup_kms = { storage = "arn:aws:kms:eu-west-3:333333333333:key/55555555-5555-5555-5555-555555555555", database = "arn:aws:kms:eu-west-3:333333333333:key/66666666-6666-6666-6666-666666666666", secrets = "arn:aws:kms:eu-west-3:333333333333:key/77777777-7777-7777-7777-777777777777", logs = "arn:aws:kms:eu-west-3:333333333333:key/88888888-8888-8888-8888-888888888888" }, secrets = { "backup-master-key" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-fr/backup-master-key-ABCDEF", "email-key-ring" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/email-key-ring-ABCDEF", "gateway-signing" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/gateway-signing-ABCDEF", "wireguard" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/wireguard-ABCDEF", "installation-signing" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/installation-signing-ABCDEF" }, backup_secret_refs = { "backup-master-key" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/backup-master-key-ABCDEF", "email-key-ring" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/email-key-ring-ABCDEF", "gateway-signing" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/gateway-signing-ABCDEF", "wireguard" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/wireguard-ABCDEF", "installation-signing" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/installation-signing-ABCDEF" }, replication_role_arn = "arn:aws:iam::333333333333:role/waitron-es-storage-replication" }
  }
  expect_failures = [output.workload_roles]
}
run "rejects_foreign_key_account" {
  command = plan
  variables {
    custody_refs = { kms = { storage = "arn:aws:kms:eu-south-2:222222222222:key/44444444-4444-4444-4444-444444444444", database = "arn:aws:kms:eu-south-2:333333333333:key/66666666-6666-6666-6666-666666666666", secrets = "arn:aws:kms:eu-south-2:333333333333:key/77777777-7777-7777-7777-777777777777", logs = "arn:aws:kms:eu-south-2:333333333333:key/88888888-8888-8888-8888-888888888888" }, backup_kms = { storage = "arn:aws:kms:eu-west-3:333333333333:key/55555555-5555-5555-5555-555555555555", database = "arn:aws:kms:eu-west-3:333333333333:key/66666666-6666-6666-6666-666666666666", secrets = "arn:aws:kms:eu-west-3:333333333333:key/77777777-7777-7777-7777-777777777777", logs = "arn:aws:kms:eu-west-3:333333333333:key/88888888-8888-8888-8888-888888888888" }, secrets = { "backup-master-key" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/backup-master-key-ABCDEF", "email-key-ring" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/email-key-ring-ABCDEF", "gateway-signing" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/gateway-signing-ABCDEF", "wireguard" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/wireguard-ABCDEF", "installation-signing" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/installation-signing-ABCDEF" }, backup_secret_refs = { "backup-master-key" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/backup-master-key-ABCDEF", "email-key-ring" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/email-key-ring-ABCDEF", "gateway-signing" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/gateway-signing-ABCDEF", "wireguard" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/wireguard-ABCDEF", "installation-signing" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/installation-signing-ABCDEF" }, replication_role_arn = "arn:aws:iam::333333333333:role/waitron-es-storage-replication" }
  }
  expect_failures = [output.workload_roles]
}
run "rejects_reversed_key_regions" {
  command = plan
  variables {
    custody_refs = { kms = { storage = "arn:aws:kms:eu-south-2:333333333333:key/44444444-4444-4444-4444-444444444444", database = "arn:aws:kms:eu-south-2:333333333333:key/66666666-6666-6666-6666-666666666666", secrets = "arn:aws:kms:eu-south-2:333333333333:key/77777777-7777-7777-7777-777777777777", logs = "arn:aws:kms:eu-south-2:333333333333:key/88888888-8888-8888-8888-888888888888" }, backup_kms = { storage = "arn:aws:kms:eu-west-1:333333333333:key/55555555-5555-5555-5555-555555555555", database = "arn:aws:kms:eu-west-3:333333333333:key/66666666-6666-6666-6666-666666666666", secrets = "arn:aws:kms:eu-west-3:333333333333:key/77777777-7777-7777-7777-777777777777", logs = "arn:aws:kms:eu-west-3:333333333333:key/88888888-8888-8888-8888-888888888888" }, secrets = { "backup-master-key" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/backup-master-key-ABCDEF", "email-key-ring" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/email-key-ring-ABCDEF", "gateway-signing" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/gateway-signing-ABCDEF", "wireguard" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/wireguard-ABCDEF", "installation-signing" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/installation-signing-ABCDEF" }, backup_secret_refs = { "backup-master-key" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/backup-master-key-ABCDEF", "email-key-ring" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/email-key-ring-ABCDEF", "gateway-signing" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/gateway-signing-ABCDEF", "wireguard" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/wireguard-ABCDEF", "installation-signing" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/installation-signing-ABCDEF" }, replication_role_arn = "arn:aws:iam::333333333333:role/waitron-es-storage-replication" }
  }
  expect_failures = [output.workload_roles]
}
run "rejects_global_store" {
  command = plan
  variables {
    storage_refs = { stream_bucket = "waitron-global-stream-333333333333-eu-south-2", snapshot_bucket = "waitron-es-snapshot-333333333333-eu-south-2", backup_buckets = { stream = "waitron-es-stream-333333333333-eu-west-3", snapshot = "waitron-es-snapshot-333333333333-eu-west-3" }, kms_key_refs = { primary = "arn:aws:kms:eu-south-2:333333333333:key/44444444-4444-4444-4444-444444444444", backup = "arn:aws:kms:eu-west-3:333333333333:key/55555555-5555-5555-5555-555555555555" } }
  }
  expect_failures = [output.workload_roles]
}
run "rejects_unscoped_replication_role" {
  command = plan
  variables {
    custody_refs = { kms = { storage = "arn:aws:kms:eu-south-2:333333333333:key/44444444-4444-4444-4444-444444444444", database = "arn:aws:kms:eu-south-2:333333333333:key/66666666-6666-6666-6666-666666666666", secrets = "arn:aws:kms:eu-south-2:333333333333:key/77777777-7777-7777-7777-777777777777", logs = "arn:aws:kms:eu-south-2:333333333333:key/88888888-8888-8888-8888-888888888888" }, backup_kms = { storage = "arn:aws:kms:eu-west-3:333333333333:key/55555555-5555-5555-5555-555555555555", database = "arn:aws:kms:eu-west-3:333333333333:key/66666666-6666-6666-6666-666666666666", secrets = "arn:aws:kms:eu-west-3:333333333333:key/77777777-7777-7777-7777-777777777777", logs = "arn:aws:kms:eu-west-3:333333333333:key/88888888-8888-8888-8888-888888888888" }, secrets = { "backup-master-key" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/backup-master-key-ABCDEF", "email-key-ring" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/email-key-ring-ABCDEF", "gateway-signing" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/gateway-signing-ABCDEF", "wireguard" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/wireguard-ABCDEF", "installation-signing" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/installation-signing-ABCDEF" }, backup_secret_refs = { "backup-master-key" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/backup-master-key-ABCDEF", "email-key-ring" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/email-key-ring-ABCDEF", "gateway-signing" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/gateway-signing-ABCDEF", "wireguard" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/wireguard-ABCDEF", "installation-signing" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/installation-signing-ABCDEF" }, replication_role_arn = "arn:aws:iam::333333333333:role/waitron-global-storage-replication" }
  }
  expect_failures = [output.workload_roles]
}
run "rejects_crossed_database_key" {
  command = plan
  variables {
    database_refs = { endpoint = "waitron-es.synthetic.invalid", port = 5432, name = "cloud_es", admin_secret_ref = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:admin-ABCDEF", kms_key_ref = "arn:aws:kms:eu-south-2:333333333333:key/99999999-9999-9999-9999-999999999999", backup_ref = "arn:aws:rds:eu-west-3:333333333333:auto-backup:synthetic" }
  }
  expect_failures = [output.workload_roles]
}
run "independent_global_permissions" {
  command   = plan
  providers = { aws = aws.global }
  variables {
    scope             = "global"
    namespace         = "waitron-cloud-global"
    oidc_issuer       = "https://oidc.eks.eu-central-1.amazonaws.com/id/0123456789ABCDEF0123456789ABCDEF"
    role_names        = { api = "api" }
    recovery_role_arn = "arn:aws:iam::222222222222:role/waitron-global-recovery"
    storage_refs      = null
    custody_refs      = { kms = { storage = "arn:aws:kms:eu-central-1:222222222222:key/44444444-4444-4444-4444-444444444444", database = "arn:aws:kms:eu-central-1:222222222222:key/66666666-6666-6666-6666-666666666666", secrets = "arn:aws:kms:eu-central-1:222222222222:key/77777777-7777-7777-7777-777777777777", logs = "arn:aws:kms:eu-central-1:222222222222:key/88888888-8888-8888-8888-888888888888" }, backup_kms = { storage = "arn:aws:kms:eu-west-1:222222222222:key/55555555-5555-5555-5555-555555555555", database = "arn:aws:kms:eu-west-1:222222222222:key/66666666-6666-6666-6666-666666666666", secrets = "arn:aws:kms:eu-west-1:222222222222:key/77777777-7777-7777-7777-777777777777", logs = "arn:aws:kms:eu-west-1:222222222222:key/88888888-8888-8888-8888-888888888888" }, secrets = {}, backup_secret_refs = {}, replication_role_arn = null }
    database_refs     = { endpoint = "waitron-global.synthetic.invalid", port = 5432, name = "cloud_global", admin_secret_ref = "arn:aws:secretsmanager:eu-central-1:222222222222:secret:admin-ABCDEF", kms_key_ref = "arn:aws:kms:eu-central-1:222222222222:key/66666666-6666-6666-6666-666666666666", backup_ref = "arn:aws:rds:eu-west-1:222222222222:auto-backup:synthetic" }
  }
  assert {
    condition     = toset(keys(output.workload_roles)) == toset(["api"]) && length(aws_iam_role_policy.runtime) == 0
    error_message = "GLOBAL_PERMISSIONS: global must operate independently without venue stores, country roles or replication"
  }
}
run "rejects_overlong_cell" {
  command = plan
  variables { cell_name = "aaaaaaaaaaaaaaaaaaaaa" }
  expect_failures = [var.cell_name]
}
run "rejects_extra_key_purpose" {
  command = plan
  variables {
    custody_refs = { kms = { extra = "arn:aws:kms:eu-south-2:333333333333:key/44444444-4444-4444-4444-444444444444", storage = "arn:aws:kms:eu-south-2:333333333333:key/44444444-4444-4444-4444-444444444444", database = "arn:aws:kms:eu-south-2:333333333333:key/66666666-6666-6666-6666-666666666666", secrets = "arn:aws:kms:eu-south-2:333333333333:key/77777777-7777-7777-7777-777777777777", logs = "arn:aws:kms:eu-south-2:333333333333:key/88888888-8888-8888-8888-888888888888" }, backup_kms = { storage = "arn:aws:kms:eu-west-3:333333333333:key/55555555-5555-5555-5555-555555555555", database = "arn:aws:kms:eu-west-3:333333333333:key/66666666-6666-6666-6666-666666666666", secrets = "arn:aws:kms:eu-west-3:333333333333:key/77777777-7777-7777-7777-777777777777", logs = "arn:aws:kms:eu-west-3:333333333333:key/88888888-8888-8888-8888-888888888888" }, secrets = { "backup-master-key" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/backup-master-key-ABCDEF", "email-key-ring" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/email-key-ring-ABCDEF", "gateway-signing" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/gateway-signing-ABCDEF", "wireguard" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/wireguard-ABCDEF", "installation-signing" = "arn:aws:secretsmanager:eu-south-2:333333333333:secret:waitron-es/installation-signing-ABCDEF" }, backup_secret_refs = { "backup-master-key" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/backup-master-key-ABCDEF", "email-key-ring" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/email-key-ring-ABCDEF", "gateway-signing" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/gateway-signing-ABCDEF", "wireguard" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/wireguard-ABCDEF", "installation-signing" = "arn:aws:secretsmanager:eu-west-3:333333333333:secret:waitron-es/installation-signing-ABCDEF" }, replication_role_arn = "arn:aws:iam::333333333333:role/waitron-es-storage-replication" }
  }
  expect_failures = [var.custody_refs]
}
run "live_copy_role" {
  command = plan
  assert {
    condition = try(aws_iam_role.stream["stream"].name == "waitron-es-a-stream" && jsondecode(aws_iam_role.stream["stream"].assume_role_policy).Statement == [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { AWS = "arn:aws:iam::333333333333:role/waitron-es-a-api" } }] && [for st in jsondecode(aws_iam_role_policy.stream["stream"].policy).Statement : jsonencode(st)] == [for st in [
      { Sid = "StreamObjects", Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], Resource = "arn:aws:s3:::waitron-es-stream-333333333333-eu-south-2/streams/*" },
      { Sid = "ListStreams", Effect = "Allow", Action = ["s3:ListBucket"], Resource = "arn:aws:s3:::waitron-es-stream-333333333333-eu-south-2", Condition = { StringLike = { "s3:prefix" = "streams/*" } } },
    ] : jsonencode(st)], false)
    error_message = "Only the account server may assume the live copy role, limited to current stream objects in Spain"
  }
}
