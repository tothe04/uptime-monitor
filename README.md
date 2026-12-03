# uptime-monitor

Service monitoring and incident handling: it checks URLs, opens an incident when one keeps failing, and sends webhook notifications. It has an HTTP API and no web interface.

## Architecture

```mermaid
flowchart LR
  user[operator] -->|HTTP API + token| api[api]
  api --> db[(PostgreSQL)]
  worker[worker] <-->|claims due checks and notifications| db
  worker -->|checks| target[monitored URLs]
  worker -->|webhooks, with retries| receiver[webhook receiver]
```

| Service | Role |
|---|---|
| `api` | manage monitors, read incidents and notifications, re-queue given-up notifications |
| `worker` | runs the checks, opens and resolves incidents, delivers notifications |
| `db` | PostgreSQL: all state, including the work queues (no separate message broker) |
| `migrate` | applies the database migrations before the application starts |
| `demo-target` | local stand-in for a monitored service and a webhook receiver |

The system is sized for one operator: one database, a few processes, one machine. The reasons for the main choices are in the [decision records](#decisions).

## Where to find what

| Topic | Implementation | Evidence |
|---|---|---|
| User flows, including failure and recovery | [docs/user-flows.md](docs/user-flows.md), [scripts/smoke.ts](scripts/smoke.ts) | [deployment](docs/evidence/README.md#deployment-environments-gitops-iac) |
| Tests and CI | [test](test), [ci.yml](.github/workflows/ci.yml) | [tests](docs/evidence/README.md#tests) |
| Artifacts, scans, SBOM, secrets | [Dockerfile](Dockerfile), [ci.yml](.github/workflows/ci.yml) | [security](docs/evidence/README.md#security-sbom-secrets) |
| Deployment, environments, version change, rollback, restore | [deploy](deploy), [docs/restore.md](docs/restore.md) | [deployment](docs/evidence/README.md#deployment-environments-gitops-iac), [recovery](docs/evidence/README.md#recovery) |
| CD / GitOps | Argo CD, [promote-production.yml](.github/workflows/promote-production.yml) | [deployment](docs/evidence/README.md#deployment-environments-gitops-iac) |
| Infrastructure as code | [infra](infra) | [deployment](docs/evidence/README.md#deployment-environments-gitops-iac) |
| Metrics, logs, dashboard, SLOs | [deploy/monitoring](deploy/monitoring), [docs/slo.md](docs/slo.md) | [observability](docs/evidence/README.md#observability) |
| AI-assisted work | [docs/ai-usage.md](docs/ai-usage.md) | |

## Quick start

Requirements: Docker with Compose v2 (running), Node.js 24 or newer, Git. Commands are for a POSIX shell; they work unchanged in PowerShell unless noted.

```bash
git clone https://github.com/tothe04/uptime-monitor.git
cd uptime-monitor
npm ci
npm run init-env
docker compose up -d --build --wait
npm run smoke
```

- `npm run init-env` writes random local secrets into `.env` (git-ignored) and never overwrites an existing file.
- `npm run smoke` plays the three user flows (about 3 minutes, mostly waiting for retries). Expected last line: `SMOKE TEST PASSED`.
- The API is on `http://localhost:3000` (`curl http://localhost:3000/readyz` answers `{"status":"ready"}`), the demo target on `http://localhost:4000`.
- Stop and remove everything, including the data: `docker compose down -v`.

| Symptom | Cause and fix |
|---|---|
| cannot connect to the Docker daemon | start Docker Desktop or the Docker service |
| `port is already allocated` | set `API_PORT` / `DEMO_PORT` in the shell or in `.env` |
| `run npm run init-env first` | `.env` is missing |
| code changes are not visible | `docker compose up -d --build --wait` |

## User flows

1. **Create a monitor** through the API; the worker checks it on its interval.
2. **Outage and recovery:** after repeated failures an incident opens and a webhook is sent; when the target recovers the incident closes and a second webhook follows.
3. **Failure of the receiver:** delivery is retried with backoff, then given up (`dead`); after the receiver is repaired the operator re-queues it, and the notifications arrive in order.

Step by step with `curl` and PowerShell: [docs/user-flows.md](docs/user-flows.md).

## API

| Method and path | Description |
|---|---|
| `GET /healthz`, `GET /readyz`, `GET /version` | liveness, readiness, running version and commit (no token) |
| `POST /api/monitors`, `GET /api/monitors`, `DELETE /api/monitors/:id` | monitors |
| `GET /api/monitors/:id/checks` | last 50 checks |
| `GET /api/incidents` | incidents |
| `GET /api/deliveries`, `POST /api/deliveries/:id/retry` | notifications, retry |

All `/api` requests need `Authorization: Bearer <API_TOKEN>`.

## Tests

```bash
npm run typecheck
npm test
```

The integration tests **drop the `public` schema** of their database and therefore run only against a database whose name ends with `_test`:

```bash
docker run -d --name monitor-test-db -e POSTGRES_PASSWORD=test-only -e POSTGRES_DB=monitor_test -p 127.0.0.1:5433:5432 postgres:17-alpine
TEST_DATABASE_URL=postgres://postgres:test-only@127.0.0.1:5433/monitor_test npm run test:integration
docker rm -f -v monitor-test-db
```

In PowerShell set the variable first: `$env:TEST_DATABASE_URL = 'postgres://postgres:test-only@127.0.0.1:5433/monitor_test'`. The tests wait up to 30 s for the database to start. The SIGTERM test is skipped on Windows and runs in CI.

## Kubernetes: staging and production

A local kind cluster with the namespaces `monitor-staging` and `monitor-production`, deployed by Argo CD from this repository. Only Docker and Node.js are needed (the other tools run in a container); `kubectl` is optional.

```bash
npm ci
npm run cluster:up
```

The first run downloads about 1 GB and takes several minutes. It creates the cluster, random secrets for each environment (kept in the cluster and in the git-ignored OpenTofu state) and Argo CD, which deploys [deploy/overlays](deploy/overlays) and [deploy/monitoring](deploy/monitoring) from the `main` branch on GitHub. To use a fork, change `repo_url` in [infra/tofu/variables.tf](infra/tofu/variables.tf) and the image name in the overlays.

```bash
export KUBECONFIG="$PWD/infra/.kube/config"      # PowerShell: $env:KUBECONFIG = "$PWD\infra\.kube\config"
kubectl get applications -n argocd               # all should become Synced and Healthy
```

| Environment | API | Size |
|---|---|---|
| staging | `http://127.0.0.1:8081` (demo target: `:8040`) | one API, one worker |
| production | `http://127.0.0.1:8082` | two APIs, two workers |

User flows against staging:

```bash
API_URL=http://127.0.0.1:8081 DEMO_URL=http://127.0.0.1:8040 API_TOKEN=$(npm run --silent tofu -- output -raw staging_api_token) npm run smoke
```

```powershell
$env:API_URL = 'http://127.0.0.1:8081'; $env:DEMO_URL = 'http://127.0.0.1:8040'; $env:API_TOKEN = (npm run --silent tofu -- output -raw staging_api_token); npm run smoke
```

Remove the cluster and its data: `npm run cluster:down`.

## Releases and rollback

Everything is a change in Git; nothing is changed in the cluster by hand.

1. A push to `main` runs [CI](.github/workflows/ci.yml): tests, secret scan of the history, one image build, SBOM, vulnerability scan, smoke test, backup and restore check, then publishing to GHCR as `sha-<commit>`.
2. CI commits the new image digest to the staging overlay; Argo CD deploys it.
3. Production: run the `promote-production` workflow (Actions tab) and merge the pull request it opens. This needs the repository setting "Allow GitHub Actions to create and approve pull requests".
4. Rollback: `git revert` the commit that changed the digest and push. Pushes that only change `deploy/` or documentation do not run CI, so nothing promotes over the rollback. Database migrations only move forward, so the older version must work with the newer schema.

`GET /version` shows which commit is running.

## Backup and restore

```bash
node scripts/db.ts backup compose                               # or staging, production
node scripts/db.ts restore compose backups/<file>.dump --yes    # replaces the data of the target
```

Procedure after losing the database, recovery point and recovery time: [docs/restore.md](docs/restore.md).

## Monitoring and logs

```bash
kubectl -n monitoring port-forward svc/grafana 3001:3000        # dashboard: http://127.0.0.1:3001 (read-only, no login)
kubectl -n monitoring port-forward svc/prometheus 9090:9090     # alerts: http://127.0.0.1:9090/alerts
```

The dashboard shows the three service level indicators, checks, notifications, API traffic and firing alerts for the chosen environment. Objectives and what to do on each alert: [docs/slo.md](docs/slo.md). To see an alert, play flow 3 against staging and wait about three minutes for `NotificationDeadLettered`.

Both processes write one JSON object per line (`time`, `level`, `msg`):

```bash
kubectl -n monitor-staging logs deploy/worker --since=1h | grep '"level":"error"'
docker compose logs worker                                       # Compose
```

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `CHECK_CONCURRENCY` | 10 | checks running at the same time in a worker |
| `REQUEST_TIMEOUT_MS` | 5000 | timeout of checks and webhooks |
| `DELIVERY_MAX_ATTEMPTS` | 5 | attempts before `dead` |
| `DELIVERY_RETRY_BASE_SECONDS` | 5 | delay before the first retry |
| `METRICS_PORT` | unset (off) | port for `/metrics` and the worker's `/healthz` |
| `API_PORT`, `DEMO_PORT` | 3000, 4000 | published ports of the Compose environment |

## Decisions

| Record | Decision |
|---|---|
| [0001](docs/adr/0001-postgres-as-queue.md) | PostgreSQL is also the work queue |
| [0002](docs/adr/0002-api-and-worker.md) | one codebase and image, separate API and worker |
| [0003](docs/adr/0003-artifacts-and-supply-chain.md) | one tested image per commit, scanned before publishing |
| [0004](docs/adr/0004-kubernetes-and-gitops.md) | Kustomize and Argo CD, one namespace per environment |
| [0005](docs/adr/0005-opentofu-for-the-cluster.md) | OpenTofu for cluster, Argo CD and secrets |
| [0006](docs/adr/0006-observability.md) | Prometheus and Grafana; logs stay on standard output |

## Known limitations

- If `CHECK_CONCURRENCY` targets of one worker stop responding at the same time, other checks wait until the timeout expires.
- A `dead` `opened` notification holds back the `resolved` notification of the incident until it is retried manually.
- The server calls the given URLs itself (SSRF risk). It is designed for a single token-protected operator; internal addresses are not filtered.
- Delivery is at-least-once; receivers can filter duplicates with the `Idempotency-Key` header.
- Logs are not collected centrally, alerts are not sent anywhere, images are not signed.
- The `checks` table grows without limit. Backups are taken by hand and stay on the local machine.
