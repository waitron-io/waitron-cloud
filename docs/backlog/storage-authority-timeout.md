# Storage-authority request timeout evidence (D212)

The original 14.7-second abort lacked an operation label. A later Linux job
reported S3 `InternalError` during startup before opening authority. The
request and any connection between the two failures remain unknown.
[Readiness diagnostic changes](https://github.com/waitron-io/waitron-cloud/pull/744)

On recurrence keep the operation label and original rejection. At startup,
read the last request (`create-bucket` or `head-bucket`), its attempt and
the separate request counts from `error.storageStartup.readiness` or
`storage_readiness_failure=`. Retain the deadlines, 120 attempts per client,
one permitted restart and owned-child cleanup. A forced port collision
reproduced the old cross-client counting error, and a throwing retry logger
reproduced a lost storage error. The repaired controls preserve the final
client's budget and original rejection.
[Counting and retry logger controls](https://github.com/waitron-io/waitron-cloud/pull/789)

## Linux reproduction check (D530)

The Linux test box passed all four cases on two revisions, including the exact
historically failing revision. The CI job's resource conditions and concurrent
files were not reproduced. Capture the next labelled failure, reproduce the
named operation on Linux and keep the logs and source hashes. Run
`node --test deploy/test-cloud/storage-authority.test.mjs` through the test-box
helper. GitHub CI supplies full qualification. D152's native-writer drain stays
separate. [Linux qualification and limits](https://github.com/waitron-io/waitron-cloud/pull/863)
