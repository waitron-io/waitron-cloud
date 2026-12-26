# D790 · Read Amazon’s returned mail and complaints in Paris

The reader and optional one-host service can be built independently of lane O.
`feat/o-d779-connected-sends` needs no agreement (`0ea61f8ef`, `relay-connection.ts:7–13`).
Land D790 after D779 2A and 2B.

1. Start with failing `ses-feedback-cli.test.ts` and `compose.test.mjs` cases.
   In `ses-feedback-cli.ts`, add `--production` beside [the test reader](../../test-cloud.md#read-feedback-for-the-stockholm-venue-mail-trial).
   Reuse `readFeedbackSettings` with `spainAccountMailPolicy`. Require Paris settings
   for account and restaurant mail, shared recipient keys and separate reader credentials.
   Refuse test mode. Keep the sending password out.
2. With 2A’s sends and 2B’s live pauses, extend `ses-feedback-worker.test.ts`
   using PostgreSQL and the fake queue. Give `runSesFeedbackConsumer` the test
   minimum of two complaints and `paidMailNotices` (`EmailOutbox` and operator ID).
   Check `applySesFeedback` blocks addresses after permanent bounces and complaints.
   Delays leave them usable. Check `readPaidRelayFailures` lists only that restaurant’s
   failed paid mail. Two qualifying complaints pause only its paid mail and queue
   owner and operator notices before deletion. Replay changes nothing.

```
Land-check:
product: 50-100
tests: 90-190
files:
- packages/registration/src/ses-feedback-cli.ts
- packages/registration/test/ses-feedback-*.test.ts
- deploy/one-host/compose.*
- deploy/one-host/.env.example
- deploy/one-host/README.md
- docs/backlog/email-feedback.md
- docs/production-email-implementation.md
- docs/ses-feedback-qualification.md
- docs/superpowers/plans/2026-12-26-d790-returned-mail.md
```

**Owner only, after approval. No lane runs these.** Document private inputs and
reader role renewal in the [one-host guide](../../../deploy/one-host/README.md#add-the-guest-menu).
Prepare the roles and D779’s new Paris file first. Keep the pilot topic’s notification
wrapper. Send repeated failures to the dead-letter queue.

```sh
export AWS_REGION=eu-west-3
aws kms create-key --cli-input-json file://key.json --query KeyMetadata.Arn
# Put the returned key identifier in both queue files and reader.json.
aws sqs create-queue --cli-input-json file://dead-letter.json
aws sqs create-queue --cli-input-json file://main.json
aws sns subscribe --cli-input-json file://subscription.json
aws iam put-role-policy --cli-input-json file://reader.json
compose --profile feedback up -d feedback
compose --profile feedback logs --tail 5 feedback
```

Keep `CLOUD_RESTAURANT_EMAIL` off until [qualification](../../ses-feedback-qualification.md)
confirms fresh health data, an empty dead-letter queue and a recorded account delivery.

**About US$1 extra per month** on the existing host and [topic](https://aws.amazon.com/sns/pricing/).
Budget 518,400 idle requests over 30 days (two ten-second waits,
`ses-feedback-service.ts:34`, `ses-feedback-queue.ts:42`). Assume 1,000 notices
under 64 KB, no retries and unused free allowances of
[1 million queue requests](https://aws.amazon.com/sqs/pricing/) and
[20,000 key operations](https://aws.amazon.com/kms/pricing/). One new key costs $1.
