# D667 cost for one Spain rehearsal

Pair one synthetic on-premises venue to Spain’s country layout in the practice account, with Paris cold copies. The owner accepts the cost before you apply a reviewed practice plan. D115 covers hosted venues separately.

## Missing work

Estimate two small reviewed changes.

1. Wire the eight pinned image roles to `deploy/aws/roots/country/outputs.tf` through the missing `renderDeployment`. Reuse runtime interfaces for workload identity, secrets, database migrations, object storage, TLS, DNS and load balancer targets. [Country-cell plan](2026-10-22-cloud-country-cell.md)
2. Prove the practice-account identity, role bindings, dedicated state, isolated DNS and teardown with the existing mocked AWS checks. Keep live DNS and customer mail outside the rehearsal.

Use `scripts/p1-observer.mjs` and the existing Amazon stop and cleanup code for up to two attempts. Stop three workers in turn. Require staff access and sign-in within 90 seconds each, at least 99% good checks afterward, and every saved record retained. Run the 10-second gateway interruption and 2-second control once.

## Cost and limit

Public on-demand USD rates checked 30 November 2026. Monthly rates use 30 days. The design’s $323/month estimate is historical.

| Resources and assumptions | Rate source |
| --- | --- |
| One standard EKS cluster $0.10/h. Three zones each with one Linux t3.medium ($0.0456/h), 20 GB gp3 ($0.088/GB-month) and NAT ($0.048/h plus 10 GB total at $0.048/GB). | [EKS](https://aws.amazon.com/eks/pricing/), [EC2 Spain](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/eu-south-2/index.json) |
| One public network load balancer (TCP 443, UDP 51820) $0.0252/h plus one capacity unit $0.006/h. Six public IPv4 (three each for NAT and balancer) $0.005/h each. | [ELB](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSELB/current/eu-south-2/index.json), [VPC](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonVPC/current/eu-south-2/index.json) |
| PostgreSQL db.t3.small with standby $0.078/h, 20 GB at $0.254/GB-month (fixture). Paris backup $0.10/GB-month. | [RDS Spain](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/eu-south-2/index.json), [RDS Paris](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/eu-west-3/index.json) |
| Four stream and snapshot buckets, one audit bucket, existing state storage. Budget 10 GB per region at $0.023/$0.024 per GB-month and $0.0053/1,000 writes. Transfer 20 GB to Paris × $0.02, 20 GB across zones × $0.01, 5 GB internet × $0.09. | [S3 Spain](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/eu-south-2/index.json), [S3 Paris](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/eu-west-3/index.json), [Transfer](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSDataTransfer/current/eu-south-2/index.json) |
| Eight regional keys $1/month each plus requests. Eleven secrets (five replicated, one database) $0.40/month each plus $0.05/10,000 calls. Optional isolated zone $0.50 first charge. | [KMS](https://aws.amazon.com/kms/pricing/), [Secrets](https://aws.amazon.com/secrets-manager/pricing/), [DNS](https://aws.amazon.com/route53/pricing/) |
| Flow/operational logs 1 GB × $0.50. Five alarms × $0.10 and ten metrics × $0.30 monthly. Audit trail first management copy free, extra $2/100,000. SNS $0.50/million after free tier. Budget monitoring free, actions beyond two $0.10/day. | [CloudWatch](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudWatch/current/eu-south-2/index.json), [Trail](https://aws.amazon.com/cloudtrail/pricing/), [SNS](https://aws.amazon.com/sns/pricing/), [Budgets](https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/) |

The layout also creates DNS records, IAM and Kubernetes identities, a VPC, internet gateway, subnets, routes, security groups and an S3 gateway endpoint.

**$16.27 for 24 h or $7.53 for 8 h** before tax. Fixed resources cost $13.11/day. The $3.16 allowance covers usage and the first zone charge. Propose a **$25 ceiling and 8 h maximum**, including teardown. The budget alerts and can block new launches where the existing action applies. Running resources keep billing until removed.

## Teardown

Before apply, verify practice-only teardown authority for protected resources and name a second operator for the deadline. Keep production deletion protections. Restore workers and start teardown after the final probe. Remove workloads and DNS records, stop replication and log producers, then delete load balancer, node groups, cluster, NAT, IPs and disks. Delete RDS, final snapshots and retained backups in both regions. Empty owned buckets of object versions, delete markers and incomplete uploads. Delete owned buckets, network, roles, zone, logs, trail, alarms, SNS and budget. Delete secret replicas then originals. Schedule key deletion with scoped authority and record the dates. Compare the owned inventory in both regions and check the bill.
