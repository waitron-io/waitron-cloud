# D667 cost for one Spain rehearsal

Pair one synthetic on-premises venue to one Spain cell (`es-01`) in the practice account, with cold copies in Paris. Get the owner’s cost acceptance before you apply. D115 covers hosted venues separately.

## Missing work

| Missing production wiring | Hands-on hours | Product lines | Test lines |
| --- | ---: | ---: | ---: |
| `renderDeployment` from the country handoff and eight pinned image roles. Reuse the manifests and migration command. | 3.5 | 140–210 | 90–140 |
| Bind workload identities to the existing per-role AWS permissions. | 2 | 55–85 | 35–60 |
| Supply synthetic secrets by reference and wire managed database, storage and the local test inbox. | 2 | 60–100 | 40–70 |
| Register the existing network load balancer’s TCP, UDP and health targets. | 3 | 80–130 | 45–80 |
| Supply basic node metrics for the existing alarms. | 1 | 25–45 | 15–25 |
| Reach the private Kubernetes API through Systems Manager on an existing worker. | 1.5 | 25–50 | 15–30 |
| Delegate an isolated practice DNS name. | 1 | 20–35 | 15–25 |
| Serve trusted TLS on the practice name and verify the HTTPS route. | 2 | 45–75 | 30–55 |
| **Planning estimate** | **16** | **450–730** | **285–485** |

Give the build its own one-page R5 code plan and budget before step 6. Check the practice roles, separate state, account budget headroom and direct AWS teardown permissions against the inventory. Keep `prevent_destroy` in the shared modules. Reuse the stop helper and observer. [Country-cell plan](2026-10-22-cloud-country-cell.md) · [Private access](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html)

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

**One 8 h window costs an estimated $7.73 before tax.** A 24 h comparison costs $16.47. Both include the full $3.36 usage allowance, including $0.15 each for requests and burst CPU. Fixed resources alone cost **$13.11/day**, above the roughly $11/day in the owner’s 30 November “Yes, once” decision. The **16 h build estimate exceeds step 6’s one working day** even before review or rehearsal. Budget that build separately before booking the run.

Allow up to 3 h for apply, deployment and the baseline, 2 h for three stops and the agreed gateway check, 1 h of margin and 2 h for teardown. Start teardown by hour six even if a check remains unfinished. A full retry gets a separate approved 8 h window after cleanup at an estimated **$7.73 more, $15.45 total before tax** using unrounded rates. Confirm tax, support version and remaining headroom before either launch.

Propose Clinton Gormley for apply and teardown, with a second operator named by the Lane G watcher to check the budget, call a stop and verify deletion independently. Confirm both operators’ access and availability before booking. Subscribe both addresses to the practice budget topic for the run and confirm delivery. The operators enforce the proposed **$25 combined stop rule including tax** by starting teardown sooner if projected charges reach it. AWS sends alerts that can arrive after the trial. [Budget notifications](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-sns-policy.html) · [Billing timing](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html)

## Teardown

Rehearse this order against the practice inventory. Restore stopped workers. Remove workloads, practice DNS records and TLS certificates. Stop replication, CloudTrail delivery and VPC flow logging. Delete the load balancer, workers, cluster, NAT, addresses and disks. Turn off practice RDS deletion protection. Delete the database, its final snapshot and retained backups in both regions through AWS. Empty bucket versions, delete markers and unfinished uploads. Delete buckets, the zone and its delegation, network, logs, trail, alarms, rehearsal budget and topic.

Remove secret replicas, then schedule the originals for deletion. The practice key administrator grants the cleanup role `kms:ScheduleKeyDeletion` on these eight keys. Schedule deletion after their last consumers are gone. Check both regions against the inventory and record deletion dates before removing temporary roles and retiring practice state. Use the account-wide budget and cost report for late charges. Scheduled keys and secrets stop accruing storage charges. [Keys](https://aws.amazon.com/kms/pricing/) · [Secrets](https://docs.aws.amazon.com/secretsmanager/latest/userguide/manage_delete-secret.html)
