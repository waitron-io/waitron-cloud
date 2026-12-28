# Identity and organisations

## Decisions and deliberate limits

The owner selected Amazon SES in an EU region on 2026-10-21, an explicit email
exception to Spain home storage. The owner accepts Stockholm (`eu-north-1`), the
configured default, or Paris (`eu-west-3`). D102 still qualifies the exact account,
entities, processing/access locations, retention and tracking controls. D565
authorises local feedback code/tests and [offline policy validation](../ses-feedback-qualification.md);
provider resources, credentials and live delivery need separate owner authority. On
22 December 2026 the owner allowed live account email for
[one pilot owner](../production-email-implementation.md#what-the-owner-allowed). Selecting SES does not prove setup
or delivery, and does not move venue databases, logs or keys out of Spain.

## Requirements and remaining work

Signup, recovery, passkeys, the authenticator app, account sessions, pairing approval, the
encrypted email queue, the security trail and disabled support grants are implemented and
checked locally, in English and Spanish. The package guides and tests describe them. Open:

- **Email.** Live delivery; authenticated bounce and complaint ingestion, suppression
  reconciliation and delivery alerts before public use ([SMTP adapter](../production-email-implementation.md)).
  A timeout or crash after provider acceptance may duplicate an email.
- **Keys.** Choose and operate the production email and factor key stores; retain each database
  backup's matching key set. Spain's sign-in policy is chosen
  ([operator guide](../authenticator-app.md)); no production key configuration is selected. Session cleanup keeps factor-referenced rows until
  a separate retention policy is approved. Password reset keeps the factor, and factor changes
  end every session (approved policy), except that a first app that connects a box keeps its own.
- **Recovery for legacy accounts.** Define it separately for unverified and passwordless
  accounts.
- **Support and platform roles.** Define the platform role, eligibility and action catalogues,
  customer approver policy, emergency route, SSH session-termination contract and the audit events
  not covered by the customer security trail before enabling
  [support grants](../temporary-support-grants.md).
- **Retention.** Choose legal and operational cutoffs for sessions, signup and password-reset
  requests (including reset records for unknown addresses), terminal delivery metadata, audit
  retention and account deletion, and measure the [dry-run](../history-cleanup.md) counts against
  the expected deployment size first. No automatic deletion is enabled. The security trail is not
  a complete compliance archive.
- **Ingress.** Validate production ingress, TLS and bot controls. Login's response floor, account
  and cooldown timing under contention, and targeted address-lockout mitigation need deployment
  measurement and the ingress policy, not a blind quota change. Rotating the shared rate key
  starts new allowances. Deployment-wide outage presentation is an ingress responsibility. Decide
  whether to accept tracking queries and trailing-slash/case aliases, and set the retirement point
  for legacy query-token links after every deployed sender generates fragments and all remaining
  query tokens have expired.
- **Passwords.** Choose, verify and operate the production compromised-password corpus; an
  external provider needs a processing-location and residency decision. No password or complete
  digest is sent externally. Review the inherited password cost for deployment.
- **Reuse.** Take code and behavioural tests from Waitron's `pre-sqlite-migration`, pinned to
  `c9d80c59a30ab1ae7a4acc0a6999e6a342de924e` in the registration plan. Keep the
  [identity source review](../identity-upstream-review.md) current (classified through
  `60dcf75a5132`, 20 November 2026) and port security fixes with failing regression tests in each
  affected repository. Local till staff need no Cloud account. Browser credential synchronisation is an
  optional follow-up.
- **A late first session answer on the sign-in page.** When the page's first session check answers
  late and names an account, it drops a password already being sent, and the page for the emailed
  code, without a word. Tried on 28 December 2026 with the answers held back. The passkey button waits
  for that answer; doing the same for the password would change what `sign-in-session-race.test.ts`
  expects, which is that the password is sent first.
- **A passkey press on a waiting box while Cloud is asked whether the box still waits.** The page asks
  this when the device's clock says that the box's hour is over. If another account signs in to the same
  browser meanwhile, the press still opens the prompt, and the passkey chosen there connects the box.
  Shown on 28 December 2026 in a browser test, on code from before the passkey button's wait too. The wait
  in `settleTie` (`apps/portal/src/app.ts`) looks the same but was only read.
- **Unexplained.** The sign-out prompt failure in CI40331684104, the earlier
  authenticator-rotation lock probes and the English/light/1280 sign-in timeouts have no captured
  ordering. Capture the request and locator stage on a recurrence and reproduce the cause before
  changing a check or deadline.

## Shared action-proof email confirmation in CI

The English, dark, desktop case in portal shard 2/6 of
[run 43490222222](https://github.com/waitron-io/waitron-cloud/actions/runs/43490222222/job/132109256464)
failed at `account-action-proof-browser.test.ts:22:399` while waiting seven seconds
for email-proof confirmation. Its cause remains unknown. The unchanged focused
file passed all eight cases on a disposable Linux guest. A separate bounded
24-case diagnostic saw every received synthetic code match its queued code and
every verification reply return 204; it did not reproduce the hosted failure.
Capture the failing verification response and browser request stage on recurrence,
then reproduce the cause before changing any check or deadline. A passing hosted
retry does not repair this failure.

## Signup checks and operator warnings

Qualify and enable Turnstile for public sign-up, password-reset and code email, reports and contact messages. The account
service and both test launchers support opt-in configuration. Deployments continue
to use the existing email confirmation and connection, mailbox and domain limits
until keys are set. Qualify the live widget with the portal's content security and
referrer policies, record supplier and cookie evidence, and wire the keys and outbound
HTTPS in Kubernetes before enabling it. Complete the evidence placeholders and have a
lawyer review the [draft browser-check privacy notice](../cloud-processing-annexes.md#4-onward-processing-and-supplier-changes)
before publishing it. High sign-up volume writes
one operator warning to the account log each UTC day. Local tests delivered the
warning to a configured operator over SMTP, including the Amazon SES delivery path
with a local relay. The hosted pilot keeps these notices in its local inbox and
sets the operator account only in action-demo mode. No deployment emails this
warning today. Spain still needs an approved mail route, live SES qualification
and `CLOUD_OPERATOR_ACCOUNT_ID` wiring in Kubernetes.

Return to the [backlog index](../backlog.md#platform-work-to-scope).
