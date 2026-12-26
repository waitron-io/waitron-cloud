# D790 · Read Amazon’s returned mail and complaints in Paris

**Before D779 lands** we can prepare the reader and host settings against synthetic
files. Lane O checks connected boxes (0ea61f8ef, relay-connection.ts:7–13).
Integrate after 2A and 2B. Keep sending off for restaurants.

1. Fail ses-feedback-cli.test.ts on missing production pause settings and compose.test.mjs
   on missing isolation. Use the existing command without flags and spainAccountMailPolicy.
   Accept only the pinned Paris settings, with both purposes required for restaurant use
   (D779’s separate fingerprint release). Share the sender’s recipient keys. For restaurant
   mail pass paidMailNotices with EmailOutbox (CLOUD_EMAIL_ACTIVE_KEY_ID, CLOUD_EMAIL_KEYS)
   and CLOUD_OPERATOR_ACCOUNT_ID. Verify the email worker receives paidMailPauseOperatorId,
   adding it if 2B omitted it. Propose the trial minimum of two complaints.
2. Run behind schema-consumer in an optional feedback profile. Mount a read-only role
   profile with automatic renewal and no sending password. Keep all active profiles in
   COMPOSE_PROFILES. Run the existing worker, history-cleanup and 2B relay-live cases
   for replay, address blocking, restaurant failures, pauses and delivery of both notices.

```
Land-check:
product: 40-100
tests: 35-90
files:
- packages/registration/src/*-cli.ts
- packages/registration/test/*-cli.test.ts
- deploy/one-host/compose.*
- deploy/one-host/.env.example
- deploy/one-host/README.md
- docs/backlog/email-feedback.md
- docs/production-email-implementation.md
- docs/ses-feedback-qualification.md
- docs/superpowers/plans/2026-12-26-d790-returned-mail.md
```

**Owner only.** Keep the [manual pilot and second-customer limits](../../production-email-implementation.md)
until explicitly released. Supply private file templates and commands in the one-host guide.
Check them offline with validateSesFeedbackPolicies. Use the reserved queue names,
topic-only key access for notifications, decrypt-only key access for the reader,
raw delivery off and a proposed five receives before isolation. No lane runs these.

```sh
export AWS_REGION=eu-west-3
aws iam create-role --cli-input-json file://role.json
aws kms create-key --cli-input-json file://key.json --query KeyMetadata.Arn
# Insert the key identifier into the queue files and reader policy.
aws sqs create-queue --cli-input-json file://dead-letter.json
aws sqs create-queue --cli-input-json file://main.json
aws iam put-role-policy --cli-input-json file://reader.json
aws sns subscribe --cli-input-json file://subscription.json
compose up -d feedback
compose logs --tail 5 feedback
aws sqs get-queue-attributes --queue-url "$DLQ_URL" --attribute-names All
# After fresh polls, recorded account delivery and an empty failure queue
aws sns unsubscribe --subscription-arn "$PILOT_MAILBOX_SUBSCRIPTION"
```

Expect stale health without a collector. Complete [qualification](../../ses-feedback-qualification.md)
before restaurant mail starts.

**About US$1 extra monthly** for one [key](https://aws.amazon.com/kms/pricing/).
Assume the existing host and [topic](https://aws.amazon.com/sns/pricing/), 518,400 idle
requests in 30 days (two ten-second waits, ses-feedback-service.ts:34 and
ses-feedback-queue.ts:42), 1,000 notices under 64 KB, no retries and unused account
allowances of [one million queue requests](https://aws.amazon.com/sqs/pricing/) and
20,000 key operations.
