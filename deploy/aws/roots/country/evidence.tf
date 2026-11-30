module "observability" {
  source           = "../../modules/observability"
  providers        = { aws = aws.country }
  scope            = "es"
  kms_key_arn      = module.custody.kms.logs
  budget_limit_usd = var.budget_limit_usd
  # Producer names are deterministic so destinations do not depend on producers.
  resources = {
    vpc_id              = module.network.network.vpc_id
    database_identifier = "waitron-es"
    cell_names          = toset([for name in keys(var.deployment.cells) : "waitron-${name}"])
    replication = { for kind in ["stream", "snapshot"] : kind => {
      source_bucket      = kind == "stream" ? local.storage_refs.stream_bucket : local.storage_refs.snapshot_bucket
      destination_bucket = local.storage_refs.backup_buckets[kind]
      rule_id            = "cold"
    } }
  }
}

locals {
  node_metrics_cells = { for name, cell in module.cell : name => cell.cell if name == "es-01" }
}

resource "aws_iam_role" "node_metrics" {
  for_each = local.node_metrics_cells
  provider = aws.country
  name     = "waitron-es-${each.key}-node-metrics"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect    = "Allow", Action = "sts:AssumeRoleWithWebIdentity"
    Principal = { Federated = "arn:aws:iam::${data.aws_caller_identity.country.account_id}:oidc-provider/${trimprefix(each.value.oidc_issuer, "https://")}" }
    Condition = { StringEquals = {
      ("${trimprefix(each.value.oidc_issuer, "https://")}:aud") = "sts.amazonaws.com"
      ("${trimprefix(each.value.oidc_issuer, "https://")}:sub") = "system:serviceaccount:amazon-cloudwatch:node-metrics"
    } }
  }] })
  # EKS must register its identity provider before IAM will admit its principal.
  depends_on = [module.workload_permissions]
}

resource "aws_iam_role_policy" "node_metrics" {
  for_each = local.node_metrics_cells
  provider = aws.country
  role     = aws_iam_role.node_metrics[each.key].name
  policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect   = "Allow"
    Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    Resource = "${module.observability.observability.logs["metrics/waitron-${each.key}"]}:log-stream:*"
  }] })
}
