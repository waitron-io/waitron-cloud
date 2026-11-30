locals {
  regional_account = "${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}"
}

resource "aws_ssm_document" "private_api" {
  count         = var.enable_private_api_access ? 1 : 0
  name          = "waitron-${var.cell_id}-private-api"
  document_type = "Session"
  content = jsonencode({
    schemaVersion = "1.0"
    description   = "Connect to the cell's private Kubernetes API"
    sessionType   = "Port"
    properties = {
      host            = trimprefix(aws_eks_cluster.cell.endpoint, "https://")
      portNumber      = "443"
      localPortNumber = "8443"
      type            = "LocalPortForwarding"
    }
  })
}

resource "aws_iam_role_policy" "private_api" {
  for_each = var.enable_private_api_access ? var.operator_role_arns : toset([])
  name     = aws_ssm_document.private_api[0].name
  role     = basename(each.key)
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ConnectWorker"
        Effect   = "Allow"
        Action   = "ssm:StartSession"
        Resource = "arn:aws:ec2:${local.regional_account}:instance/*"
        Condition = {
          StringEquals = { "ssm:resourceTag/waitron:cell" = var.cell_id }
          BoolIfExists = { "ssm:SessionDocumentAccessCheck" = "true" }
        }
      },
      { Sid = "UseApiDocument", Effect = "Allow", Action = "ssm:StartSession", Resource = "arn:aws:ssm:${local.regional_account}:document/${aws_ssm_document.private_api[0].name}" },
      {
        Effect    = "Allow"
        Action    = ["ssmmessages:OpenDataChannel", "ssm:TerminateSession"]
        Resource  = "arn:aws:ssm:${local.regional_account}:session/*"
        Condition = { StringEquals = { "ssm:resourceTag/aws:ssmmessages:session-id" = "$${aws:userid}" } }
      },
      { Effect = "Allow", Action = "eks:DescribeCluster", Resource = "arn:aws:eks:${local.regional_account}:cluster/${aws_eks_cluster.cell.name}" },
      {
        Effect   = "Allow"
        Action   = ["autoscaling:SuspendProcesses", "autoscaling:ResumeProcesses"]
        Resource = [for name in values(local.worker_group_names) : "arn:aws:autoscaling:${local.regional_account}:autoScalingGroup:*:autoScalingGroupName/${name}"]
      }
    ]
  })
}
