# Linux download-supervision fixture timing (D126)

PR312 run39944688693 failed the stale-process Linux fixture after both 0.3-second
installer attempts exceeded their deadlines. That run did not capture the stalled
phase. The fixture now records process IDs, elapsed times and each installer or
cleanup step before removing its temporary directory.

Controlled contention reproduced a setup-budget failure, and
[PR315](https://github.com/waitron-io/waitron-cloud/pull/315) gave the fixture enough time without
changing any assertion or production download limit. The historical run's exact phase remains
unknown. Later contention runs are in the `nightly-mutations` diagnostic logs. Run the focused checks with
`node --test --test-timeout=30000 scripts/ci-download.test.mjs scripts/ci-download-linux.test.mjs scripts/ci-download-diagnostics.test.mjs`.

One broader macOS workflow check also exhausted its separate one-second attempts. Its cause remains
unattributed. If it recurs, capture its process and step timings before changing
that separate fixture's bound.

## Browser-source qualification still open

Retire retained apt-only setup only after hosted browser qualification. A source
change needs two consecutive full exact-head runs and its independent merge run,
with one install attempt and every portal/UI-smoke case executed. Controlled
signed-archive checks alone do not qualify a public mirror's availability.

The Azure/primary archive slowness, kernel.org refusal, Princeton connection and
expired-chain failures remain unexplained. Keep TLS, signed release/index/package
verification and bounded fallback; never trust an expired certificate. The
historical Microsoft publication mismatch, compressed-index update timeout and
later index-hash timeout remain unattributed. The temporary-configuration warning's
relation to the timeout is unknown; retain labelled request/stage evidence.

Compact Deb822 URI fields, capitalised hostnames and ARM archive locations remain
unqualified. Confirm a changed runner source format before widening support.
Unreadable-source preflight does not make subsequent writes atomic. A warning
for an unchanged inventory is not qualification of an unfamiliar source format.
The separate registry manifest 502 and IPv6 Mailpit pull route failure retain
unknown outside causes; acquisition retries do not establish provider recovery.
