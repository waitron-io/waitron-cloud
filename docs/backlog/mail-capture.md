# Mail capture investigations

## Portal reset-mail boundary reporting

The authenticator reset and Spanish monitoring recovery emails were missing.
A 202 and its confirmation screen do not establish delivery. Capture the
queue, worker, SMTP and inbox evidence from the next natural failure before
changing delivery or capture. The ten monitoring, signup, recovery and
authenticator lookups share the bounded observer. Three Debian trials passed
all 63 checks. The relationship to the venue signup/reset receipt, which
found a message queued and unsent, remains unknown.
[Portal observer and controls](https://github.com/waitron-io/waitron-cloud/pull/980)

The outbox read shares one second between obtaining a connection and querying
it. A stalled or overlapping read leaves the worker, SMTP and inbox evidence
available and reports the outbox as unavailable. Keep the original assertion,
single lookup, recipient match and deadline.
[Connection and redaction controls](https://github.com/waitron-io/waitron-cloud/pull/1024)

## Package-test Mailpit send timeout

Two five-second sends left account mail pending with no recorded SMTP stage.
A stalled reverse-DNS reply reproduced a greeting timeout on Linux. Disabling
reverse lookup in the package-test launcher let that experiment deliver.
Other stacks retain their Mailpit settings. Capture the SMTP stage on
recurrence. The two original failures remain unexplained.
[SMTP greeting reproduction and fix](https://github.com/waitron-io/waitron-cloud/pull/1311)

## Account HTTP reset-mail capture

Account HTTP's signup/recovery journey failed to find a reset message in
Mailpit on CI. The unchanged shard passed locally. On a Linux recurrence,
read the queue states, attempt counts, worker outcomes, SMTP handoff and inbox
matches before deciding which boundary failed. Keep the original assertion,
single lookup, deadline and redaction.
[Account HTTP reset-mail investigation](https://github.com/waitron-io/waitron-cloud/pull/558)

## Tests that emptied the shared inbox

All portal test files share one Mailpit inbox. `connect-method-browser` and
`connect-method-code-browser` deleted every message in it, and a forced run showed that this removes
another file's message. They now delete only the messages to their own address (`forgetMail` in
`apps/portal/test/fixtures.ts`). Whether this caused any of the missing messages above, or the
failures at `journey.test.ts:68`, is unproved.
