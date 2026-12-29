data "aws_caller_identity" "current" {}
data "aws_region" "current" {}
locals {
  issuer = trimprefix(var.oidc_issuer, "https://")
  role_secrets = var.scope == "global" ? {} : {
    api = ["email-key-ring", "installation-signing", "gateway-signing", "backup-master-key"], portal = [], registration-worker = ["email-key-ring", "installation-signing"], backup-worker = ["backup-master-key"], backup-verifier = ["backup-master-key"], remote-gateway = ["gateway-signing", "wireguard"], remote-reconciler = ["gateway-signing"], monitor-worker = ["email-key-ring"]
  }
  runtime_secrets = { for role in keys(var.role_names) : role => [for purpose in lookup(local.role_secrets, role, []) : var.custody_refs.secrets[purpose]] if length(lookup(local.role_secrets, role, [])) > 0 }
  source_buckets  = var.storage_refs == null ? [] : ["arn:aws:s3:::${var.storage_refs.stream_bucket}", "arn:aws:s3:::${var.storage_refs.snapshot_bucket}"]
  source_objects  = var.storage_refs == null ? [] : ["arn:aws:s3:::${var.storage_refs.stream_bucket}/${var.prefixes.stream}*", "arn:aws:s3:::${var.storage_refs.snapshot_bucket}/${var.prefixes.snapshot}*"]
  backup_objects  = var.storage_refs == null ? [] : ["arn:aws:s3:::${var.storage_refs.backup_buckets.stream}/${var.prefixes.stream}*", "arn:aws:s3:::${var.storage_refs.backup_buckets.snapshot}/${var.prefixes.snapshot}*"]
  server_objects  = var.storage_refs == null ? [] : [local.source_objects[1], "${local.source_buckets[1]}/incoming/*"]
  stream          = var.storage_refs != null && contains(keys(var.role_names), "api") ? toset(["stream"]) : toset([])
  restore         = var.storage_refs != null && contains(keys(var.role_names), "api") ? toset(["restore"]) : toset([])
}
resource "aws_iam_openid_connect_provider" "cell" {
  url            = var.oidc_issuer
  client_id_list = ["sts.amazonaws.com"]
}
resource "aws_iam_role" "workload" {
  for_each = var.role_names
  name     = "waitron-${var.scope}-${var.cell_name}-${each.key}"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect = "Allow", Action = "sts:AssumeRoleWithWebIdentity", Principal = { Federated = aws_iam_openid_connect_provider.cell.arn }
    Condition = { StringEquals = {
      ("${local.issuer}:aud") = "sts.amazonaws.com"
      ("${local.issuer}:sub") = "system:serviceaccount:${var.namespace}:${each.value}"
    } }
  }] })
}
resource "aws_iam_role_policy" "runtime" {
  for_each = local.runtime_secrets
  name     = "waitron-${var.scope}-${var.cell_name}-${each.key}"
  role     = aws_iam_role.workload[each.key].name
  policy = jsonencode({ Version = "2012-10-17", Statement = concat([
    { Sid = "ReadApplicationSecrets", Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = each.value },
    { Sid = "DecryptApplicationSecrets", Effect = "Allow", Action = ["kms:Decrypt"], Resource = var.custody_refs.kms.secrets, Condition = { StringEquals = { "kms:ViaService" = "secretsmanager.${local.primary_region}.amazonaws.com", "kms:EncryptionContext:SecretARN" = each.value } } }
    ], flatten([for enabled in(contains(["backup-worker", "backup-verifier"], each.key) ? [true] : []) : [
      { Sid = "SnapshotObjects", Effect = "Allow", Action = each.key == "backup-worker" ? ["s3:GetObject", "s3:GetObjectVersion"] : ["s3:GetObject"], Resource = local.source_objects[1] },
      { Sid = "SnapshotEncryption", Effect = "Allow", Action = ["kms:Decrypt"], Resource = var.custody_refs.kms.storage, Condition = { StringEquals = { "kms:ViaService" = "s3.${local.primary_region}.amazonaws.com" }, StringLike = { "kms:EncryptionContext:aws:s3:arn" = local.source_objects[1] } } }
      ]]), flatten([for enabled in(each.key == "backup-worker" ? [true] : []) : [
      { Sid = "CreateMonth", Effect = "Allow", Action = ["s3:PutObject"], Resource = local.backup_objects[1], Condition = { StringEquals = { "s3:if-none-match" = "*" }, StringLike = { "s3:x-amz-copy-source" = "${var.storage_refs.snapshot_bucket}/${var.prefixes.snapshot}*" } } },
      { Sid = "ReadMonth", Effect = "Allow", Action = ["s3:GetObject"], Resource = local.backup_objects[1] },
      { Sid = "MonthEncryption", Effect = "Allow", Action = ["kms:GenerateDataKey", "kms:Decrypt"], Resource = var.custody_refs.backup_kms.storage, Condition = { StringEquals = { "kms:ViaService" = "s3.${local.backup_region}.amazonaws.com" }, StringLike = { "kms:EncryptionContext:aws:s3:arn" = local.backup_objects[1] } } },
      { Sid = "ListStoredVersions", Effect = "Allow", Action = ["s3:ListBucketVersions"], Resource = [local.source_buckets[1], "arn:aws:s3:::${var.storage_refs.backup_buckets.snapshot}"], Condition = { StringLike = { "s3:prefix" = ["${var.prefixes.snapshot}*", "incoming/*"] } } },
      { Sid = "ReadCopyRule", Effect = "Allow", Action = ["s3:GetReplicationConfiguration"], Resource = local.source_buckets[1] },
      { Sid = "DestroyVersions", Effect = "Allow", Action = ["s3:DeleteObjectVersion"], Resource = concat(local.server_objects, [local.backup_objects[1]]) }
      ]]), flatten([for enabled in(each.key == "api" ? [true] : []) : [
      { Sid = "StoreNewFiles", Effect = "Allow", Action = ["s3:PutObject"], Resource = local.server_objects, Condition = { Null = { "s3:if-none-match" = "false" } } },
      { Sid = "MarkDaily", Effect = "Allow", Action = ["s3:PutObjectTagging"], Resource = local.source_objects[1], Condition = { StringEquals = { "s3:RequestObjectTag/schedule" = "daily" }, "ForAllValues:StringEquals" = { "s3:RequestObjectTagKeys" = ["schedule"] } } },
      { Sid = "ReadFiles", Effect = "Allow", Action = ["s3:GetObject"], Resource = local.server_objects },
      { Sid = "ListSnapshots", Effect = "Allow", Action = ["s3:ListBucket"], Resource = local.source_buckets[1], Condition = { StringLike = { "s3:prefix" = "${var.prefixes.snapshot}*" } } },
      { Sid = "HideUploads", Effect = "Allow", Action = ["s3:DeleteObject"], Resource = local.server_objects[1] },
      { Sid = "FileEncryption", Effect = "Allow", Action = ["kms:GenerateDataKey", "kms:Decrypt"], Resource = var.custody_refs.kms.storage, Condition = { StringEquals = { "kms:ViaService" = "s3.${local.primary_region}.amazonaws.com" }, StringLike = { "kms:EncryptionContext:aws:s3:arn" = local.server_objects } } }
  ]])) })
}
# The account server takes this role on for each restore and narrows it to one file.
resource "aws_iam_role" "restore" {
  for_each             = local.restore
  name                 = "waitron-${var.scope}-${var.cell_name}-restore"
  max_session_duration = 3600
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect = "Allow", Action = "sts:AssumeRole", Principal = { AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/${aws_iam_role.workload["api"].name}" }
  }] })
}
resource "aws_iam_role_policy" "restore" {
  for_each = local.restore
  name     = "waitron-${var.scope}-${var.cell_name}-restore"
  role     = aws_iam_role.restore[each.key].name
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Sid = "SnapshotObjects", Effect = "Allow", Action = ["s3:GetObject"], Resource = local.source_objects[1] },
    { Sid = "SnapshotEncryption", Effect = "Allow", Action = ["kms:Decrypt"], Resource = var.custody_refs.kms.storage, Condition = { StringEquals = { "kms:ViaService" = "s3.${local.primary_region}.amazonaws.com" }, StringLike = { "kms:EncryptionContext:aws:s3:arn" = local.source_objects[1] } } },
    { Sid = "ReadMonth", Effect = "Allow", Action = ["s3:GetObject"], Resource = local.backup_objects[1] },
    { Sid = "MonthEncryption", Effect = "Allow", Action = ["kms:Decrypt"], Resource = var.custody_refs.backup_kms.storage, Condition = { StringEquals = { "kms:ViaService" = "s3.${local.backup_region}.amazonaws.com" }, StringLike = { "kms:EncryptionContext:aws:s3:arn" = local.backup_objects[1] } } }
  ] })
}

resource "aws_iam_role" "stream" {
  for_each             = local.stream
  name                 = "waitron-${var.scope}-${var.cell_name}-stream"
  max_session_duration = 3600
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect = "Allow", Action = "sts:AssumeRole", Principal = { AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/${aws_iam_role.workload["api"].name}" }
  }] })
}
resource "aws_iam_role_policy" "stream" {
  for_each = local.stream
  name     = aws_iam_role.stream[each.key].name
  role     = aws_iam_role.stream[each.key].name
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Sid = "StreamObjects", Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], Resource = local.source_objects[0] },
    { Sid = "ListStreams", Effect = "Allow", Action = ["s3:ListBucket"], Resource = local.source_buckets[0], Condition = { StringLike = { "s3:prefix" = "${var.prefixes.stream}*" } } },
  ] })
}
