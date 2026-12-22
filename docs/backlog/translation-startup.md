# Translation startup failure evidence (D574)

**Open; the startup cause is unknown.** The packaged translation worker's launcher has failed
repeatedly around its 20-second Compose command limit, which PR #1173 also hit. Passing runs of the
same launcher do not repair it, and no link between the first failure and the later ones is established.

| Date | Job | What was recorded |
| --- | --- | --- |
| 4 November | [run 41869210294](https://github.com/waitron-io/waitron-cloud/actions/runs/41869210294/job/126711566104) | Exit 255 after about 20.3 seconds, bootstrap still waiting. The log kept no process error or signal, so it cannot tell a deadline from another Compose exit. |
| 17 November | [PR #1282](https://github.com/waitron-io/waitron-cloud/actions/runs/44182558014/job/134390665850) | Exit 255 with `ETIMEDOUT`; the command returned after 135,848 ms, with an empty service list. |
| 18 November | [PR #1298](https://github.com/waitron-io/waitron-cloud/actions/runs/44284215135/job/134733197758) | Exit 255 with `ETIMEDOUT` after 20,007 ms. Bootstrap had finished, PostgreSQL was still starting, and the migration and translation containers were only created. |
| 13 December | [PR #1659](https://github.com/waitron-io/waitron-cloud/actions/runs/49101821072/job/151041566415) | Exit 255 with `ETIMEDOUT` at 20,025 ms while creating the bootstrap container; the service list was empty. |

On failure the fixture prints `compose-result` (arguments, exit status, signal, process error code and
elapsed time) and a separate two-second read of the services' states, before cleanup. If CI fails
again, start from the service or bootstrap boundary they name. Keep the 20-second command and
30-second test limits, the migration digest refusal, and the worker dispatch and local provider
environment assertions. Cleanup of a descendant that outlives the state read is not established.
