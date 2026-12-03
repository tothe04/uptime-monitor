# 0004: Kubernetes with Kustomize and Argo CD, one namespace per environment

## Context
The system needs reproducible deployments to separate staging and production environments, version changes and a way back, and a record in Git of what runs where. It is developed and operated by one person on one machine.

## Decision
- **Cluster:** a local kind cluster (Kubernetes in Docker). It is real Kubernetes without cloud costs. See [ADR 0005](0005-opentofu-for-the-cluster.md) for how it is created.
- **Environments:** two namespaces, `monitor-staging` and `monitor-production`, in the same cluster. Each has its own database, secrets and replicas. Two clusters would double the memory use of a laptop without separating anything the namespaces do not.
- **Manifests:** Kustomize. [deploy/base](../../deploy/base) describes the system once; the overlays in [deploy/overlays](../../deploy/overlays) hold only the differences (image, replicas, ports, the demo target in staging, a disruption budget in production). No templating language and nothing to install.
- **Delivery:** Argo CD watches `deploy/overlays/<environment>` on `main` and applies changes automatically. Manual changes in the cluster are reverted. A release is a change of one image digest in an overlay, so every deployment, every upgrade and every rollback is a Git commit.
- **Promotion:** CI publishes the image of every commit on `main` and then commits its digest to the staging overlay. Production gets the staging digest only through the `promote-production` workflow, which opens a pull request; merging it is the approval.
- **Order of a deployment** (Argo CD sync waves): database, then the migration job, then the API and the worker. The migration job runs once per deployment.
- **Images are referenced by digest**, not by a tag that can move.
- **Secrets** are not in Git: they are generated when the cluster is created and live only in the cluster and in the local OpenTofu state.

## Consequences
- A rollback is `git revert` of the promotion commit. Database migrations only move forward, so the previous version must work with the newer schema: add columns and tables first, remove them in a later release.
- Staging and production share the cluster and its failures; they are separate for configuration and data only.
- The database is a single instance on a persistent volume. That fits this system's size; real production use would need a managed or replicated database and backups (see the remaining work in the README).
- Argo CD must be able to read the repository and the cluster the image registry. Both are public for this project; for private ones credentials would have to be added to the cluster.
- The release commits are made by CI with the repository token and go straight to `main`. Branch protection that blocks direct pushes would have to allow that bot, or staging would have to be promoted through pull requests too.
- CI ignores pushes that only change `deploy/` (the promotion and rollback commits) or documentation. Their manifests are still checked in pull requests, but a direct push of a broken manifest is only caught by Argo CD, which then refuses to sync.
- A slow CI run can finish after a newer one and then point staging at the older image; the next push corrects it.
- The worker's liveness probe was added only after both environments ran an image with a health endpoint: configuration in `deploy/base` reaches both environments at once, images do not.
