# Evidence

## Continuous integration

| Date recorded | Run | Result |
|---|---|---|
| 2026-11-30 | [GitHub Actions run 46507405281](https://github.com/tothe04/uptime-monitor/actions/runs/46507405281) | passed (as seen by the repository owner) |

At the time of that run the workflow ([ci.yml](../../.github/workflows/ci.yml)) ran the type check, the unit tests, the integration tests against PostgreSQL 17 and the image build.

## 2026-12-03: production rollback through Git

Afterwards a newer build was promoted again by pull request: [roll forward](2026-12-03/02-roll-forward-production.txt); both environments ran the same image.

[Rollback drill](2026-12-03/01-rollback-production.txt): the promotion commit was reverted, Argo CD redeployed the previous build, 120 of 120 availability probes succeeded and the old version answered 56 seconds after the revert commit (with a manual refresh of Argo CD). The versions did not differ in database schema.

## 2026-12-01: failure drill with a broken release

[Broken staging release and recovery](2026-12-01/11-failure-drill-bad-release.txt): an image that does not exist was released to staging; the migration job failed before the application was touched and staging kept serving (45 of 45 probes). The revert was blocked by the waiting job and had to be unblocked by hand; the job has a deadline since then (not re-drilled).

## 2026-12-01: first deployment by Argo CD and automatic staging promotion

[Argo CD status, digests, pods, /version and the smoke test of the promoted build](2026-12-01/10-argocd-first-deployment.txt). After the push, both applications became `Synced` and `Healthy`, CI committed the digest of the new image to the staging overlay (commit `df6f20f`, made by the CI bot), Argo CD rolled staging over to it without any manual step, and production kept the older image. The CI run link is still to be added. The upgrade to production through the pull request and the drills followed (see above).

## 2026-12-01: Kubernetes cluster, staging and production

Local runs: [cluster created by OpenTofu](2026-12-01/07-cluster-up.txt), [user flows in staging](2026-12-01/08-smoke-staging.txt), [summary of the manifest checks and the bug found](2026-12-01/09-kubernetes-summary.txt). The parts that needed the repository (Argo CD, the promotions, upgrade and rollback) were verified later, see above.

## 2026-12-01: full local re-test before the first push

[Summary](2026-12-01/01-summary.txt), [SBOM](2026-12-01/03-sbom.cdx.json), [vulnerability report](2026-12-01/04-vulnerabilities.txt), [smoke test](2026-12-01/05-smoke.txt), [README followed in a clean copy](2026-12-01/06-readme-check.txt). Still local only: the new workflows have not run on GitHub.

The re-test found a real problem. The vulnerability database had been updated, and the image from the day before now failed the Trivy gate because of a fixable HIGH OpenSSL finding (CVE-2026-124709). A newer base image did not help, so the Dockerfile now upgrades the operating system packages while building ([ADR 0003](../adr/0003-artifacts-and-supply-chain.md)). The final image has 0 known vulnerabilities and passes the gate. The workflow files also passed actionlint.

## 2026-11-30: artifacts, security scans and SBOM

These files describe the first build of that day; its base image was replaced on 2026-12-01 (see above).

**Local runs only.** They used the working tree on top of commit `a9859bd` with the changes not yet committed. The extended CI workflow, the publishing to GHCR and the release workflow have **not run on GitHub yet**.

| File | Content | Result |
|---|---|---|
| [01](2026-11-30/01-integration.txt) | integration tests including `/version` (Windows) | 8 passed, 1 skipped |
| [02](2026-11-30/02-secret-scan.txt) | gitleaks on history and files, plus a detection check with a planted fake token | no leaks; planted token detected |
| [03](2026-11-30/03-sbom.cdx.json) | CycloneDX SBOM of the image | generated |
| [04](2026-11-30/04-vulnerabilities.txt) | Trivy report of all findings | 7 medium, 4 low in Alpine packages; 0 in Node packages; 0 high or critical |
| [05](2026-11-30/05-smoke.txt) | the three user flows against that image | passed |

The Trivy gate (fixable HIGH or CRITICAL findings and embedded secrets) and the Dockerfile misconfiguration check both exited with code 0. Some of the medium and low findings already have fixed Alpine packages (for example OpenSSL and zlib); they do not block the build and should disappear with a base image update.

## 2026-11-27: fixes for four bugs and one test safety gap

Environment: Windows 11, Node.js 24.15.0, Docker Engine 28.0.4, PostgreSQL 17 (`postgres:17-alpine`). The outputs come from local runs; the repository had no commit at the time, so they cannot be tied to a commit id. The CI run listed above happened later.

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
