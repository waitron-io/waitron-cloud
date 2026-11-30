# D667 cost for one Spain rehearsal

Pair one synthetic on-site venue to one three-machine group in Spain (`es-01`), with cold copies in Paris. Use the practice account. D115 covers hosted venues separately.

- **Price.** One 8 h rehearsal costs **$7.73 before tax**. At **$13.11/day** fixed and **$16.47/day** with usage, it exceeds the roughly $11/day in the owner’s “Yes, once” decision, relayed by the watcher at 08:59 CET on 30 November. Get the owner’s acceptance before any paid work.
- **Time.** The build needs an estimated **16–24 hands-on hours**, before separate review and rehearsal. Even 16 h exceeds the one-working-day budget for D667’s three-stop rehearsal. Agree a separate build budget and one-page code plan before booking the run.
- **Retry.** One attempt fits the 8 h plan. A full retry needs a new owner approval and its own 8 h window after cleanup. Allow **$7.73 more, $15.45 total before tax** at unrounded rates. Propose one **$25 stop rule including tax** across any windows the owner approves.

## Missing work

| Missing production wiring | Low estimate (hours) | Product lines | Test lines |
| --- | ---: | ---: | ---: |
| `renderDeployment` from the country handoff and eight pinned image roles. Reuse the manifests and migration command. | 3.5 | 140–210 | 90–140 |
| Bind workload identities to the existing per-role AWS permissions. | 2 | 55–85 | 35–60 |
| Supply synthetic secrets by reference and wire managed database, storage and the local test inbox. | 2 | 60–100 | 40–70 |
| Register the existing network load balancer’s TCP, UDP and health targets. | 3 | 80–130 | 45–80 |
| Supply basic node metrics for the existing alarms. | 1 | 25–45 | 15–25 |
| Reach the private Kubernetes API through Systems Manager on an existing worker. | 1.5 | 25–50 | 15–30 |
| Delegate an isolated practice DNS name. | 1 | 20–35 | 15–25 |
| Serve trusted TLS on the practice name and verify the HTTPS route. | 2 | 45–75 | 30–55 |
| **Total** | **16** | **450–730** | **285–485** |

Allow eight extra hours for identity, load-balancer targets and TLS integration. Check practice roles, separate state, budget headroom and direct AWS teardown permissions. Keep `prevent_destroy` in shared modules. Reuse the observer and Amazon stop helper. [Country-cell plan](2026-10-22-cloud-country-cell.md) · [Private access](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html) · [Observer](../../../scripts/p1-observer.mjs) · [Stop helper](../../../scripts/amazon-run.mjs)

## Cost and limit

Public on-demand USD rates checked 30 November 2026. Divide monthly rates by 30. The historical Spain rows total $323/month, about $11/day. [Deployment design](../specs/2026-10-22-cloud-production-deployment-design.md#11-day-one-and-what-it-costs)

| Resources and rates | Fixed per day | Usage allowance | Source |
| --- | ---: | ---: | --- |
| One EKS 1.35 cluster at $0.10/h. Three zones each with a Linux t3.medium at $0.0456/h, 20 GB gp3 at $0.088/GB-month and NAT at $0.048/h. NAT processes 10 GB total at $0.048/GB. | $9.315 | $0.480 | [EKS](https://aws.amazon.com/eks/pricing/), [Support calendar](https://docs.aws.amazon.com/eks/latest/userguide/kubernetes-versions.html), [EC2 Spain](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/eu-south-2/index.json) |
| One network load balancer (TCP 443, UDP 51820) at $0.0252/h, one capacity unit at $0.006/h for 24 h. Six public IPv4 at $0.005/h each. | $1.325 | $0.144 | [ELB](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSELB/current/eu-south-2/index.json), [VPC](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonVPC/current/eu-south-2/index.json) |
| PostgreSQL db.t3.small with standby at $0.078/h and 20 GB at $0.254/GB-month. Allow a 20 GB Paris copy at $0.10/GB-month. | $2.041 | $0.067 | [RDS Spain](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/eu-south-2/index.json), [RDS Paris](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/eu-west-3/index.json) |
| Four stream and snapshot buckets, one audit bucket and existing state storage. Allow 10 GB per region at $0.023/$0.024 per GB-month. Transfer 20 GB to Paris at $0.02/GB, 20 GB across zones at $0.01/GB on each billed side and 5 GB to the internet at $0.09/GB. | $0 | $1.266 | [S3 Spain](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/eu-south-2/index.json), [S3 Paris](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/eu-west-3/index.json), [Transfer](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSDataTransfer/current/eu-south-2/index.json), [Zone transfer](https://aws.amazon.com/ec2/pricing/on-demand/#Data_Transfer) |
| Eight keys at $1/month. Five secrets, five replicas and one database secret at $0.40/month each. One isolated DNS zone if needed, $0.50 first charge. | $0.413 | $0.500 | [KMS](https://aws.amazon.com/kms/pricing/), [Secrets](https://aws.amazon.com/secrets-manager/pricing/), [DNS](https://aws.amazon.com/route53/pricing/) |
| Five alarms at $0.10/month. Logs 1 GB at $0.50 and ten custom node metrics at $0.30/month. First audit management copy and budget monitoring are free. | $0.017 | $0.600 | [CloudWatch](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudWatch/current/eu-south-2/index.json), [Trail](https://aws.amazon.com/cloudtrail/pricing/), [Budgets](https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/) |
| $0.15 each for requests and burst CPU. Requests include bucket writes, keys, secrets and budget notifications. | $0 | $0.300 | [EC2 Spain rates above](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/eu-south-2/index.json) · [SNS](https://aws.amazon.com/sns/pricing/) |

Both estimates charge the full $3.36 usage allowance. Prorate the $13.11 fixed day for eight hours. The inventory also includes DNS records, role and cluster access bindings, a VPC, internet gateway, subnets, routes, security groups and an S3 gateway endpoint.

Allow up to 3 h for apply, deployment and the baseline, 2 h for three machine stops and the gateway’s 2 s and 10 s checks, 1 h of margin and 2 h for teardown. Confirm tax, support version and remaining headroom before launch.

Lane G applies the layout, runs the stops and tears it down. The watcher can stop the run and independently verifies deletion in the practice account. As directed by the watcher at 11:34 CET on 30 November, send budget alerts only to the address already on the practice account. Set the alert threshold to $25 and confirm delivery. AWS alerts can arrive after the trial, so both operators track time and inventory. Start teardown by hour six, or sooner if the inventory grows or the combined estimate including teardown and tax reaches $25. [Budget notifications](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-sns-policy.html) · [Billing timing](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html)

## Teardown

Rehearse this order against the practice inventory. Restore stopped workers. Remove workloads, practice DNS records and TLS certificates. Have the parent-zone operator remove the practice delegation by hand. Wait for the delegation's DNS cache lifetime to pass before deleting any child zone you created for this rehearsal. Stop replication, CloudTrail delivery and VPC flow logging. Delete the load balancer, workers, cluster, NAT, addresses and disks. Turn off practice RDS deletion protection. Delete the database, its final snapshot and retained backups in both regions through AWS. Empty bucket versions, delete markers and unfinished uploads. Delete the buckets, network, logs, trail, alarms, rehearsal budget and topic. Delete any child zone created for this rehearsal directly through AWS, using the teardown permissions. Keep a pre-existing zone you referenced.

Remove secret replicas, then schedule the originals for deletion. The practice key administrator grants the cleanup role `kms:ScheduleKeyDeletion` on these eight keys. Schedule deletion after their last consumers are gone. Check both regions against the inventory and record deletion dates before removing temporary roles and retiring practice state. Use the account-wide budget and cost report for late charges. Scheduled keys and secrets stop accruing storage charges. [Keys](https://aws.amazon.com/kms/pricing/) · [Secrets](https://docs.aws.amazon.com/secretsmanager/latest/userguide/manage_delete-secret.html)
