# 0005: OpenTofu for the cluster, Argo CD installation and secrets

## Context
The cluster and everything Argo CD needs before it can take over (its own installation and the secrets) must be reproducible with one command, and the tools must not have to be installed by hand.

## Decision
- **OpenTofu** (the open-source fork of Terraform) describes the kind cluster, the namespaces, the generated secrets and the installation of Argo CD with its two applications ([infra/tofu](../../infra/tofu)). Terraform would work as well; OpenTofu is used because it is open source and needs no account.
- Providers and versions are pinned exactly, and their checksums are recorded in `.terraform.lock.hcl`.
- **A toolbox container** ([infra/toolbox](../../infra/toolbox)) holds OpenTofu and kubectl with checksum-verified binaries. `npm run cluster:up` builds it and runs OpenTofu inside, so the host needs only Docker and Node.js.
- **Secrets** (database password, API token per environment) are created by OpenTofu from random values. They exist in the OpenTofu state (git-ignored) and in the cluster, and are read by the pods through `secretKeyRef`.
- **Split of responsibilities:** OpenTofu creates what must exist before Argo CD runs (cluster, secrets, Argo CD itself). Argo CD deploys the application. Changing the application never needs OpenTofu, and a Git change never needs cluster credentials.

## Consequences
- The OpenTofu state contains the secrets in plain text. It stays local and git-ignored; losing it means recreating the cluster. A shared setup would need an encrypted remote state or a secrets manager (for example SOPS or Sealed Secrets).
- Secrets are not rotated automatically. `tofu apply -replace=...` creates new ones.
- The `kind` provider does not publish a signing key, so its signature cannot be verified; the lock file still pins its checksum.
- The first `cluster:up` downloads about 1 GB (Argo CD and tool images).
