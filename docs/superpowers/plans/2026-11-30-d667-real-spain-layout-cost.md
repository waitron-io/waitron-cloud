# D667 cost for one Spain rehearsal

Pair one synthetic on-premises venue to one Spain cell (`es-01`) in the practice account, with cold copies in Paris. Get the owner’s cost acceptance before you apply. D115 covers hosted venues separately.

## Missing work

1. Connect the eight pinned image roles to `deploy/aws/roots/country/handoff.tf` through the missing `renderDeployment`. Bind workload identities, fill synthetic secrets, run migrations, connect storage, register load-balancer targets and enable node metrics. Qualify private cluster access through a Systems Manager session on an existing worker, a delegated practice name and trusted TLS. Use the local test inbox. [Country-cell plan](2026-10-22-cloud-country-cell.md) · [Private access](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html)
2. Review the practice account, scoped roles, separate state and teardown before applying. Shared OpenTofu modules retain `prevent_destroy`. Verify that the practice teardown role can delete the protected resources directly through AWS using the run’s inventory. Confirm the account-wide budget and its remaining headroom. Use the existing observer and stop helper for D667 step 6.

## Cost and limit

Public on-demand USD rates checked 30 November 2026. Monthly rates use 30 days. The design’s $323/month estimate is historical.

| Resources and assumptions | Rate source |
| --- | --- |
| One EKS cluster on 1.35 standard support at $0.10/h. Three zones each with one Linux t3.medium ($0.0456/h), 20 GB gp3 ($0.088/GB-month) and NAT ($0.048/h plus 10 GB total at $0.048/GB). | [EKS](https://aws.amazon.com/eks/pricing/), [Support calendar](https://docs.aws.amazon.com/eks/latest/userguide/kubernetes-versions.html), [EC2 Spain](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/eu-south-2/index.json) |
| One public network load balancer (TCP 443, UDP 51820) $0.0252/h plus one capacity unit $0.006/h. Six public IPv4 (three each for NAT and balancer) $0.005/h each. | [ELB](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSELB/current/eu-south-2/index.json), [VPC](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonVPC/current/eu-south-2/index.json) |
| PostgreSQL db.t3.small with standby $0.078/h, 20 GB at $0.254/GB-month (fixture). Paris backup $0.10/GB-month. | [RDS Spain](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/eu-south-2/index.json), [RDS Paris](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/eu-west-3/index.json) |
| Four stream and snapshot buckets, one audit bucket, existing state storage. Budget 10 GB per region at $0.023/$0.024 per GB-month and $0.0053/1,000 writes. Transfer 20 GB to Paris × $0.02, 20 GB across zones × $0.02 for both billed ends, 5 GB internet × $0.09. | [S3 Spain](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/eu-south-2/index.json), [S3 Paris](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/eu-west-3/index.json), [Transfer](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSDataTransfer/current/eu-south-2/index.json), [Zone transfer](https://aws.amazon.com/ec2/pricing/on-demand/#Data_Transfer) |
| Eight regional keys $1/month each plus requests. Five secrets, five replicas and one database secret at $0.40/month each plus $0.05/10,000 calls. Optional isolated zone $0.50 first charge. | [KMS](https://aws.amazon.com/kms/pricing/), [Secrets](https://aws.amazon.com/secrets-manager/pricing/), [DNS](https://aws.amazon.com/route53/pricing/) |
| Logs 1 GB × $0.50. Five alarms × $0.10 and ten basic node metrics × $0.30 monthly. Audit trail first management copy free, extra $2/100,000. SNS $0.50/million after free tier. Budget monitoring free. | [CloudWatch](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudWatch/current/eu-south-2/index.json), [Trail](https://aws.amazon.com/cloudtrail/pricing/), [SNS](https://aws.amazon.com/sns/pricing/), [Budgets](https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/) |

The layout also creates DNS records, role and cluster access bindings, a VPC, internet gateway, subnets, routes, security groups and an S3 gateway endpoint.

**$16.47 for 24 h or $7.73 for 8 h** before tax. Both include the whole $3.36 usage allowance, including load-balancer capacity, node metrics and $0.15 each for requests and burst CPU. Fixed resources cost $13.11/day. Propose a **$25 authorisation cap including tax and 8 h total**. Confirm tax, support version and inventory before launch. Stop for teardown by hour six or earlier if projected charges reach the cap. Confirm budget alerts reach both operators. Billing alerts can lag beyond the trial. [Budget timing](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html)

## Teardown

Name the second operator and rehearse this order against the planned inventory. Restore stopped workers. Remove workloads, practice DNS records and TLS certificates. Stop replication, CloudTrail delivery and VPC flow logging. Delete the load balancer, workers, cluster, NAT, addresses and disks. Turn off practice RDS deletion protection. Delete the database, its final snapshot and retained backups in both regions through AWS. Empty bucket versions, delete markers and unfinished uploads. Delete buckets, the zone and its delegation, network, logs, trail, alarms, rehearsal budget and topic.

Remove secret replicas, then schedule the originals for deletion. The practice key administrator grants the cleanup role `kms:ScheduleKeyDeletion` on these eight keys. Schedule deletion after their last consumers are gone. Check both regions against the inventory and record deletion dates before removing temporary roles and retiring practice state. Use the account-wide budget and cost report for late charges. Scheduled keys and secrets stop accruing storage charges. [Keys](https://aws.amazon.com/kms/pricing/) · [Secrets](https://docs.aws.amazon.com/secretsmanager/latest/userguide/manage_delete-secret.html)
