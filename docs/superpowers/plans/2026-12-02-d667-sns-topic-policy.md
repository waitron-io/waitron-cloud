# D667 SNS topic policy fix

The Staging rehearsal should be able to attach the operator alert policy and continue the reviewed country plan from its partial state. SNS rejected the topic policy in `SetTopicAttributes` with `Policy statement action out of service scope!`.

1. In `deploy/aws/modules/observability/tests/observability.tftest.hcl`, add an assertion to `budget_source_permissions` that the insecure-transport deny on the operator topic covers the explicit [SNS topic policy actions](https://docs.aws.amazon.com/sns/latest/dg/sns-access-policy-language-api-permissions-reference.html#sns-supported-policy-actions). Run the existing mocked plan test and watch the action assertion fail against `sns:*`. Keep the existing publisher and transport assertions.
2. In `deploy/aws/modules/observability/main.tf`, enumerate the documented topic actions for that deny only. Keep the principal, topic ARN, secure-transport condition and both service grants. Rerun the same test and check formatting. Update the existing P4 backlog note with what remains to be rehearsed.
3. Give the Staging administrator the same change for the already extracted bundle and a fresh plan from the existing S3 state. Require the watcher to review that plan before the owner applies it. The live apply will establish whether SNS accepts the policy. Keep CloudShell storage changes in the private handoff. No new tool or AWS call in tests.

Estimated additions are 4 product lines, 6 test lines and one backlog sentence. The 11:57 CET watcher dispatch sets a 13:30 CET confirmation cutoff and a 14:00 CET apply cutoff.
