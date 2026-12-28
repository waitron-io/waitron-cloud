# Support and the operator console (D609)

The [D609 approved design](../superpowers/specs/2026-11-07-cloud-operator-console-support-design.md)
covers paired-box reports, automatic sending, country feature lists and standard 24-hour
support access. The owner approved the design on 8 November 2026, including omitting
author names and letting staff hide text that contains personal data. The [synthetic
browser check](../../apps/portal/test/sent-reports-browser.test.ts) covers exact Sent
reports for the current owner, including automatic sends for test venues.
Cloud accepts a report dated before the current owner took over and omits it from both accounts' Sent reports.
The report example at switch-on stays with Waitron.
Cloud's [browser rehearsal](../../apps/portal/test/country-feature-requests-browser.test.ts)
covers sending, voting, anonymous comments and hiding shared text. The [account check](../../packages/account-http/test/country-feature-requests.test.ts)
checks that two venues or successive owners in the same organisation share a vote. The Waitron
feature form remains open.
Cloud still needs production support for automatic report receipts and private bug status.
Authenticated country issue linking, GitHub status refresh and grant integration remain open. Production operator access,
account search outside a venue, and history for refused email displays or
report listings remain open.
Joining country lists waits for a second country and an
owner decision. Privacy, retention and qualified country support authority remain open.
Decide how to handle repeated personal-data text and how to erase votes when you erase
the associated suggestions or organisations. Before enabling comments beyond the disposable
demo, settle comment retention, including comments under a hidden suggestion, erasure with
a venue or suggestion, and audit retention.
The [test command](../local-monitoring.md#inspect-staff-problem-reports) lists automatic codes across
versions. [New code notices](../box-error-reports.md#new-codes) queue for both environments.
Pending-action operator notices still need a production mail route.
