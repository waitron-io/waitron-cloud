# Mail capture investigations

## Owner handover sign-in

On 28 December, [the portal handover test](https://github.com/waitron-io/waitron-cloud/actions/runs/52303437863/job/161757662997)
could not find the verification email. The inbox returned HTTP 200 with zero
messages. The log shows accepted sign-in mail across the test, but does not
identify which delivery belonged to this lookup. Check the latest delivery and
inbox together on recurrence.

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

## Portal journey failure at `journey.test.ts:68`

**Open.** This test failed in CI on 28 December 2026 and passed when run again. From #1760
(25 December) one other portal test file, and from #1794 (27 December) two, emptied the inbox that all
portal test files share; a forced run showed that this can remove another file's message. That is the
likely cause, not proved. They now delete only their own address's messages (`forgetMail` in `apps/portal/test/fixtures.ts`). If the test
fails again, start from the mail evidence it prints. The investigations above are older than those
deletes.
