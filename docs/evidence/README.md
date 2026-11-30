# Evidence

## 2026-11-27: fixes for four bugs and one test safety gap

Environment: Windows 11, Node.js 24.15.0, Docker Engine 28.0.4, PostgreSQL 17 (`postgres:17-alpine`). The outputs come from local runs; the repository had no commit at the time, so they cannot be tied to a commit id. **There is no GitHub Actions run yet.**

The files were recorded with Hungarian title lines. On 2026-11-30 these titles (and one annotation in file 08) were translated into English, and the README section, which was in Hungarian, was removed from file 14. The command output was not changed.

| Bug | Test (`test/integration/regressions.test.ts`) | Before | After |
|---|---|---|---|
| The `resolved` notification overtook a `dead` `opened` notification | `"resolved" is held back while "opened" is dead-lettered` | failed | passed |
| The cause of a network error was lost (`fetch failed`) | `a failed probe reports the underlying network error` | failed | passed |
| A target that did not answer held back other checks | `a hanging target does not delay checks of other monitors` | 9/20 monitors in 3.5 s | 20/20 in 779 ms (Linux) |
| Shutdown lost a running check if another one had failed | `shutdown waits for running checks even after another check failed` | failed | passed (Linux; skipped on Windows) |

Fifth fix: the tests used to drop the schema of whatever database they were given. No run from before this fix was recorded; file 08 and a unit test show that the safeguard works.

| File | Content |
|---|---|
| [01](2026-11-27/01-regressions-before.txt) | regression tests against the unfixed code (0/4) |
| [02](2026-11-27/02-flows-before.txt) | original integration tests before the fix (4/4) |
| [03](2026-11-27/03-typecheck.txt) | type check |
| [04](2026-11-27/04-unit.txt) | unit tests (10/10) |
| [05](2026-11-27/05-integration-linux-after.txt) | integration tests on Linux (8/8) |
| [06](2026-11-27/06-integration-windows-after.txt) | integration tests on Windows (7 passed, 1 skipped) |
| [07](2026-11-27/07-npm-audit.txt) | `npm audit` |
| [08](2026-11-27/08-test-database-guard.txt) | trial of the test database safeguard |
| [09](2026-11-27/09-clean-start.txt) | startup from a fresh copy of the repository with an empty volume (the local Docker image cache was kept) |
| [10](2026-11-27/10-smoke-flows.txt) | the three user flows (`npm run smoke`) |
| [11](2026-11-27/11-worker-shutdown.txt) | graceful stop and restart of the worker |
| [12](2026-11-27/12-worker-log.txt) | end of the structured worker log |
| [13](2026-11-27/13-images.txt) | image ids and digests |
| [14](2026-11-27/14-changes.diff) | source, test and script changes of the fix |

### Reproducing

The results after the fix can be reproduced with the commands in the "Verification" section of the README. The integration run on Linux (the test database container is called `monitor-test-db` here):

```powershell
docker run --rm --network container:monitor-test-db -v "${PWD}:/app:ro" -w /app -e TEST_DATABASE_URL=postgres://postgres:test-only@127.0.0.1:5432/monitor_test node:24-alpine sh -c "node --test --test-concurrency=1 test/integration/*.test.ts"
```
