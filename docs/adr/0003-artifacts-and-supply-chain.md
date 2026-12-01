# 0003: One tested image per commit, scanned before publishing

## Context
Deployments need an identifiable artifact that can be rolled back to. A compromised dependency, base image or CI tool is a realistic risk: the Trivy releases and GitHub Action tags were hijacked in March 2026 ([GHSA-69fq-xp46-6x23](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23)).

## Decision
- CI builds the image once. The same file is scanned, smoke tested and then pushed to GHCR as `sha-<commit>`.
- A `vX.Y.Z` Git tag only adds a version tag to that image. Deployments should reference the digest.
- Trivy produces the vulnerability report and the CycloneDX SBOM; gitleaks scans the Git history.
- The build fails on HIGH or CRITICAL findings that have a fix. All findings are still reported.
- Actions are pinned by commit SHA, container images by digest. Scanners run as containers without access to the Docker socket. Dependabot proposes updates after a 7-day cooldown. Major version jumps of npm packages and container images are ignored: its first proposals (PostgreSQL 19, Node 25, TypeScript 7) would have broken the data volume or left the supported Node LTS line, and are decided by hand.
- The runtime image contains no package manager. Operating system packages are upgraded while building (`apk upgrade`), because Alpine publishes fixes before the Node image is rebuilt: on 2026-12-01 a fixable HIGH OpenSSL finding failed the scan even on the newest base image.

## Consequences
- Findings without a fix do not block releases, so the full report has to be read now and then.
- A newly published vulnerability can fail the build of an unrelated change.
- Dependabot does not update the scanner images in `ci.yml` or the CI database image; they are updated by hand.
- The `apk upgrade` step makes the image content depend on the day it is built, even though the base image is pinned. The SBOM of each build records what it actually contains.
- Images are not signed and have no provenance attestation yet.
- Releasing a commit requires that its CI run has already published the image.
