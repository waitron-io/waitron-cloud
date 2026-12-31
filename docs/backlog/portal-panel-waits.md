# Recovery and remote browser waits (D530)

[PR #877's first CI run](https://github.com/waitron-io/waitron-cloud/actions/runs/41440510102/job/125260999361)
timed out twice (Spanish recovery code field, four seconds; English remote-name navigation, three
seconds; dark, 390 pixels). Neither identifies a cause, and the unchanged files pass 88 Linux cases.
A failure now reports its named step, the last 100 browser events and a redacted panel snapshot;
response headers do not prove a completed body, and a page-change event does not prove a reload.

**Open:** capture a diagnostic recurrence, reproduce its recorded boundary, then fix the proved
cause without changing the checks or deadlines. Do not repeat the passing baseline without a new
lead.

## Owner handover enrolment wait

Five CI jobs (PRs #1282, #1313, #1318, #1320, #1321) timed out waiting for `.factor-codes` without
recording the activation response. A code-boundary race in the fixture reproduces the wait and is
fixed; the CI cause is unproved. If it returns, capture the activation response.

## Owner recovery enrolment wait

PRs [#1284](https://github.com/waitron-io/waitron-cloud/actions/runs/44200297572/job/134452537917),
[#1293](https://github.com/waitron-io/waitron-cloud/actions/runs/44250866011/job/134621079335) and
[#1294](https://github.com/waitron-io/waitron-cloud/actions/runs/44251418394/job/134622955872) exceeded six
seconds after adding a passkey during box recovery. The email recovery case hit the same wait in
[#1495](https://github.com/waitron-io/waitron-cloud/actions/runs/46202416323/job/141157454608).
A Linux browser test reproduced the email timeout when the passkey list started between pressing
and releasing Add a passkey. The list returned successfully and no registration request reached
the server. The Add button now stays available during the first list read. The box test still covers
late proof-status and passkey-list replies. The original CI jobs lacked passkey response traces,
so their exact cause remains open. The email case now records passkey responses on failure, and
both cases record recovery completion responses.

## Identity window opened behind the page

[One job on #1763](https://github.com/waitron-io/waitron-cloud/actions/runs/51798736023/job/160136904089)
timed out waiting for "Your passkey was added." The test helper marks the session as verified in the
database, and a press made while the page's earlier `/action-proof` read is still under way uses the
older "not verified" answer. Holding that answer back reproduces the wait;
`prepareBrowserActionWindow` now waits up to 8 seconds for the read, then fails by name. The job
recorded no calls, so its own cause is inferred. If the same wait in that test
(`pairing-hour-browser.test.ts`) times out again, it prints the `/action-proof` answers and the text of
the identity and passkey panels.

## Changed-email sign-in wait

Two CI jobs ([first](https://github.com/waitron-io/waitron-cloud/actions/runs/44204279476/job/134466278462),
[second](https://github.com/waitron-io/waitron-cloud/actions/runs/44897437907/job/136826078589)) timed out
after the confirmation click; a reproduced disabled-button window is fixed. If it returns, use the
trace to see whether confirmation reached the server.

[Run 53030067955](https://github.com/waitron-io/waitron-cloud/actions/runs/53030067955/job/164204202847)
timed out waiting for Sign in in English, dark theme, at 1280 px. Confirmation reached the server.
The test checked the successful response and dropped it deliberately
(`apps/portal/test/account-security-browser.test.ts:101–106`). The trace ends with a session
request at 429 ms. Check where that read stopped if this happens again.

[Run 53051233496](https://github.com/waitron-io/waitron-cloud/actions/runs/53051233496/job/164274229617)
hit the same wait in English, dark theme, at 1280 px. The browser trace ends at 421 ms
with a session request after the dropped reply. It shows no response to that read.

## Sign-out and session revocation

Returning to Account or first opening Venues could leave a button enabled until the session check
started loading the page's data. The button then disabled mid-click. Browser tests hold both replies
and check that Sign out in the menu, Sign out beside another device on Account and Sign out on Venues stay disabled through
both waits, then send one request on the next click. On Venues this covers loading the venue list. Sign out uses the same guard on
Billing, Remote access, `/connect` and `/recover`, outside these browser cases. The cause of the
historical sign-out CI timeout remains open.

[Run 43694844056](https://github.com/waitron-io/waitron-cloud/actions/runs/43694844056/job/132753088334)
timed out at sign-out waiting four seconds for the sign-in heading
(`fiscal-registry-removed-browser.test.ts:63`); a recurrence needs priority root-cause work.
