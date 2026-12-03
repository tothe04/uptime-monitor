# Evidence

Recorded outputs of checks and drills. The dates are in the files. Older and duplicate outputs were removed on 2026-12-03; they remain in the Git history.

## Continuous integration

Every push to `main` and every pull request runs [ci.yml](../../.github/workflows/ci.yml); the runs are listed on the [Actions page](https://github.com/tothe04/uptime-monitor/actions). The commits that CI made itself ("Deploy ... to staging") and the pull requests opened by `promote-production` are visible in the Git history.

## Tests

| File | Shows |
|---|---|
| [bugfix-regressions-before](tests/bugfix-regressions-before.txt) | four regression tests written for suspected bugs, all failing on the unfixed code |
| [bugfix-integration-after](tests/bugfix-integration-after.txt) | the same tests and the original ones passing after the fixes (Linux) |
| [test-database-guard](tests/test-database-guard.txt) | the tests refuse to wipe a database whose name does not end with `_test` |

The four bugs: a `resolved` notification overtaking a `dead` `opened` one; the lost cause of network errors; one unresponsive target holding back other checks (9 of 20 checked in 3.5 s before, 20 of 20 in 779 ms after); a running check lost during shutdown.

## Security, SBOM, secrets

| File | Shows |
|---|---|
| [secret-scan](security/secret-scan.txt) | gitleaks finds nothing in history and files, and does find a planted fake token |
| [vulnerability-retest](security/vulnerability-retest.txt) | the scan failed on a fixable HIGH OpenSSL finding and passed after the fix |
| [vulnerabilities](security/vulnerabilities.txt) | Trivy report of the fixed image |
| [sbom.cdx.json](security/sbom.cdx.json) | CycloneDX SBOM (each CI run also attaches a fresh one) |

## Reproducibility

| File | Shows |
|---|---|
| [fresh-clone](reproducibility/fresh-clone.txt) | the whole README followed from a clean clone of GitHub: quick start, tests, backup and restore, `cluster:up` (115 s, all applications healthy after 267 s), smoke test on staging, monitoring, `cluster:down` |
| [readme-check](reproducibility/readme-check.txt) | the README followed in a clean copy of the repository |

## Deployment, environments, GitOps, IaC

| File | Shows |
|---|---|
| [cluster-up](deployment/cluster-up.txt) | OpenTofu creates cluster, secrets and Argo CD; a second plan changes nothing |
| [argocd-first-deployment](deployment/argocd-first-deployment.txt) | Argo CD deploys from Git, CI promotes a new build to staging by itself, the three user flows pass there |
| [production-promotion](deployment/production-promotion.txt) | promotion to production through a pull request |

## Recovery

| File | Shows |
|---|---|
| [failure-drill](recovery/failure-drill.txt) | a release of a non-existent image: the migration job stops it, staging keeps serving (45 of 45 probes); the revert was blocked by the waiting job and unblocked by hand, and the job got a deadline (not drilled again) |
| [backup-restore-drill](recovery/backup-restore-drill.txt) | the staging database volume deleted and restored from a backup: API ready 21 s later, data since the backup lost as expected; CI repeats a restore on every run |
| [rollback-drill](recovery/rollback-drill.txt) | production rolled back by `git revert`: 120 of 120 probes succeeded, previous version running 56 s after the commit |

## Observability

| File | Shows |
|---|---|
| [metrics-and-alert-drill](observability/metrics-and-alert-drill.txt) | scrape targets, counters, an alert firing and clearing (local cluster, temporary environment) |
| [dashboard](observability/dashboard.jpg) | the Grafana dashboard of staging after the smoke test (the delivery indicator is red because the test gives up a notification on purpose) |
| [argocd-staging-metrics](observability/argocd-staging-metrics.txt) | the stack deployed by Argo CD; staging's targets, counters and the three SLIs after the smoke test; an alert correctly firing for production while it still ran an image without metrics, and no alerts after its promotion |
