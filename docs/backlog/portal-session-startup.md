# Portal session test startup

**Open; historical cause unknown.** One local full portal run passed 195 of 196 cases, but
`test/session.test.ts:59` timed out after three seconds waiting for the initial signed-in screen.
Running that file separately passed both cases.

Both session cases now trace navigation and their first signed-in wait with bounded, redacted
request events, and a failure adds an allowlisted heading and the fake-clock time
(`node --test apps/portal/test/session-startup.test.ts` checks the report). Capture a diagnostic
recurrence before attributing a cause. Keep every original assertion and deadline.
