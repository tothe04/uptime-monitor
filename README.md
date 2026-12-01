# uptime-monitor

Service monitoring and incident handling: it checks URLs, opens an incident when one keeps failing, and sends webhook notifications.

## Architecture

```
client ──► api (Fastify) ──► PostgreSQL ◄── worker ──► monitored URLs
                                               └─────► webhook receiver
```

| Service | Role |
|---|---|
| `api` | HTTP API: manage monitors, read incidents and notifications |
| `worker` | runs the checks, opens and resolves incidents, sends webhook notifications with retries |
| `db` | PostgreSQL: all state, including the work queues |
| `migrate` | applies the database migrations at startup and exits |
| `demo-target` | local stand-in for a monitored service and a webhook receiver, for trying the system out |

The system has no web interface; everything is done through the HTTP API (the examples below use `curl` and PowerShell). Decisions: [docs/adr](docs/adr). AI usage: [docs/ai-usage.md](docs/ai-usage.md).

## Quick start

Requirements:

- Docker with Compose v2 (running)
- Node.js 24 or newer (only for the helper scripts: `.env` creation, tests and the smoke test)
- Git. Works on Linux, macOS and Windows; the commands below are given for a POSIX shell (`bash`) and for PowerShell where they differ.

```bash
git clone https://github.com/tothe04/uptime-monitor.git
cd uptime-monitor
npm ci
npm run init-env
docker compose up -d --build --wait
```

- `npm run init-env` writes random local secrets into `.env` (git-ignored). It never overwrites an existing file.
- The first start builds the image and takes a few minutes; later starts take seconds.
- Without `.env` Compose stops with the message `run npm run init-env first`.

The API now listens on `http://localhost:3000` and the demo target on `http://localhost:4000` (both only on the local machine). If a port is taken, choose others before starting, for example `API_PORT=3100 DEMO_PORT=4100` (bash) or `$env:API_PORT=3100; $env:DEMO_PORT=4100` (PowerShell), or put them into `.env`. The examples below assume the default ports.

Check that it works:

```bash
curl http://localhost:3000/readyz
```

Expected: `{"status":"ready"}`. Then run the automated check of all three user flows (about 3 minutes, mostly waiting for the retry backoff):

```bash
npm run smoke
```

Expected last line: `SMOKE TEST PASSED`. The test creates its own monitor and deletes it at the end.

Stop and remove everything, including the database volume:

```bash
docker compose down -v
```

### Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Cannot connect to the Docker daemon` or similar | Docker is not running; start Docker Desktop or the Docker service |
| `port is already allocated` | choose other ports with `API_PORT` / `DEMO_PORT` (see above) |
| `run npm run init-env first` | `.env` is missing; run `npm run init-env` |
| `/version` shows revision `unknown` | the image was built locally without `GIT_SHA`; harmless |
| code changes are not visible | rebuild with `docker compose up -d --build --wait` |
| `smoke` fails with a connection error | the stack is not up; check `docker compose ps` and `docker compose logs` |

## User flows

These are the same flows `npm run smoke` plays. Preparation (the token comes from the `.env` file):

```bash
TOKEN=$(grep '^API_TOKEN=' .env | cut -d= -f2)
```

```powershell
$token = (Get-Content .env | Select-String '^API_TOKEN=').Line.Split('=')[1]
$h = @{ Authorization = "Bearer $token" }
```

### 1. Create a monitor

The URLs use the Compose service name `demo-target`, because the worker runs inside the Compose network. Checks run every 5 seconds here.

```bash
curl -s -X POST http://localhost:3000/api/monitors -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"demo","url":"http://demo-target:4000/service","webhookUrl":"http://demo-target:4000/webhook","intervalSeconds":5}'
```

```powershell
$body = @{ name = 'demo'; url = 'http://demo-target:4000/service'; webhookUrl = 'http://demo-target:4000/webhook'; intervalSeconds = 5 } | ConvertTo-Json
Invoke-RestMethod http://localhost:3000/api/monitors -Method Post -Headers $h -ContentType 'application/json' -Body $body
```

### 2. Outage, incident, notification, recovery

Make the demo service fail:

```bash
curl -s -X POST http://localhost:4000/service/down
```

```powershell
Invoke-RestMethod http://localhost:4000/service/down -Method Post
```

After about 15 seconds (3 failed checks) there is an incident, and the webhook receiver has been notified:

```bash
curl -s http://localhost:3000/api/incidents -H "Authorization: Bearer $TOKEN"
curl -s http://localhost:4000/webhook
```

```powershell
Invoke-RestMethod http://localhost:3000/api/incidents -Headers $h
Invoke-RestMethod http://localhost:4000/webhook
```

Repair the service. After a few seconds the incident gets a `resolved_at` time and a second notification arrives:

```bash
curl -s -X POST http://localhost:4000/service/up
```

```powershell
Invoke-RestMethod http://localhost:4000/service/up -Method Post
```

### 3. Failure path: unreachable webhook receiver

Make the receiver fail, then cause a new outage:

```bash
curl -s -X POST http://localhost:4000/webhook/down
curl -s -X POST http://localhost:4000/service/down
```

```powershell
Invoke-RestMethod http://localhost:4000/webhook/down -Method Post
Invoke-RestMethod http://localhost:4000/service/down -Method Post
```

Delivery is retried with exponential backoff (5, 10, 20, 40 s) and becomes `dead` after the 5th failed attempt (about 75 seconds after the incident opened, so roughly 90 seconds after the outage started; list the deliveries only after that, otherwise the status is still `pending`). The `resolved` notification of the same incident stays `pending` until `opened` has been delivered. Recovery: bring the receiver back, look up the `dead` notification, and re-queue it (here its id is `1`):

```bash
curl -s -X POST http://localhost:4000/webhook/up
curl -s http://localhost:3000/api/deliveries -H "Authorization: Bearer $TOKEN"
curl -s -X POST http://localhost:3000/api/deliveries/1/retry -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{}'
```

```powershell
Invoke-RestMethod http://localhost:4000/webhook/up -Method Post
Invoke-RestMethod http://localhost:3000/api/deliveries -Headers $h
Invoke-RestMethod http://localhost:3000/api/deliveries/1/retry -Method Post -Headers $h -ContentType 'application/json' -Body '{}'
```

Both notifications are delivered, in order. Remember to repair the service (`/service/up`) afterwards.

## API

| Method and path | Description |
|---|---|
| `GET /healthz`, `GET /readyz` | liveness and readiness (no token) |
| `GET /version` | version and Git commit of the running build (no token) |
| `POST /api/monitors`, `GET /api/monitors`, `DELETE /api/monitors/:id` | monitors |
| `GET /api/monitors/:id/checks` | last 50 checks |
| `GET /api/incidents` | incidents |
| `GET /api/deliveries`, `POST /api/deliveries/:id/retry` | notifications, retry |

All `/api` requests need the header `Authorization: Bearer <API_TOKEN>`.

## Verification

```bash
npm run typecheck
npm test
```

The integration tests need a disposable database because they **drop the `public` schema**. As a safeguard they run only against a database whose name ends with `_test`:

```bash
docker run -d --name monitor-test-db -e POSTGRES_PASSWORD=test-only -e POSTGRES_DB=monitor_test -p 127.0.0.1:5433:5432 postgres:17-alpine
TEST_DATABASE_URL=postgres://postgres:test-only@127.0.0.1:5433/monitor_test npm run test:integration
```

```powershell
$env:TEST_DATABASE_URL = 'postgres://postgres:test-only@127.0.0.1:5433/monitor_test'; npm run test:integration
```

The database needs a few seconds to start; if the tests report a connection error, run them again. The worker SIGTERM test is skipped on Windows (the signal cannot be sent to a child process); it runs on Linux and in CI.

Remove the test database:

```bash
docker rm -f -v monitor-test-db
```

`npm run smoke` plays the three flows against the running Compose environment (see Quick start). Recorded results: [docs/evidence](docs/evidence).

## Kubernetes: staging and production

The system also runs on a local Kubernetes cluster (kind) with two environments, `monitor-staging` and `monitor-production`, deployed by Argo CD from this repository. Requirements: Docker and Node.js 24 (everything else runs in a container); `kubectl` is optional, for looking around. Decisions: [ADR 0004](docs/adr/0004-kubernetes-and-gitops.md), [ADR 0005](docs/adr/0005-opentofu-for-the-cluster.md).

```bash
npm ci
npm run cluster:up
```

The first run downloads about 1 GB (tool container, OpenTofu providers, Argo CD images) and takes several minutes. It creates the cluster, a random database password and API token for each environment (kept only in the cluster and in the git-ignored OpenTofu state), and Argo CD with one application per environment. Argo CD then deploys what is in [deploy/overlays](deploy/overlays) on the `main` branch of this repository (`https://github.com/tothe04/uptime-monitor.git`; to use a fork, set `repo_url` in [infra/tofu/variables.tf](infra/tofu/variables.tf) and the image name in the overlays). Watch it:

```bash
export KUBECONFIG="$PWD/infra/.kube/config"
kubectl get applications -n argocd
kubectl get pods -A
```

```powershell
$env:KUBECONFIG = "$PWD\infra\.kube\config"
kubectl get applications -n argocd
kubectl get pods -A
```

Both applications should become `Synced` and `Healthy` after a few minutes. The environments are published on the local machine only:

| Environment | API | Notes |
|---|---|---|
| staging | `http://127.0.0.1:8081` | one API and one worker, plus the demo target on `http://127.0.0.1:8040` |
| production | `http://127.0.0.1:8082` | two APIs and two workers |

Check which version runs, and play the three user flows against staging (the token comes from the OpenTofu state):

```bash
curl http://127.0.0.1:8081/version
API_URL=http://127.0.0.1:8081 DEMO_URL=http://127.0.0.1:8040 API_TOKEN=$(npm run --silent tofu -- output -raw staging_api_token) npm run smoke
```

```powershell
curl.exe http://127.0.0.1:8081/version
$env:API_URL = 'http://127.0.0.1:8081'; $env:DEMO_URL = 'http://127.0.0.1:8040'; $env:API_TOKEN = (npm run --silent tofu -- output -raw staging_api_token); npm run smoke
```

Releasing and rolling back is done in Git, never in the cluster:

- Every push to `main` that passes [CI](.github/workflows/ci.yml) publishes an image; CI then commits its digest to `deploy/overlays/staging/kustomization.yaml`, and Argo CD deploys it to staging.
- To release to production, run the `promote-production` workflow (Actions tab, "Run workflow"). It opens a pull request that sets the production digest to the staging one; merging it deploys. This needs the repository setting "Allow GitHub Actions to create and approve pull requests".
- To roll back, revert the commit that changed the digest (`git revert <commit>`, push); Argo CD redeploys the previous image. Commits that only change `deploy/` do not run CI, so nothing rebuilds and promotes over the rollback. `/version` shows the revision that is running. Staging follows the newest code again with the next push that changes code.
- Database migrations only move forward, so a version you roll back to must work with the newer schema (see ADR 0004).

Remove everything, including the cluster and its data:

```bash
npm run cluster:down
```

## Artifacts and releases

On every push to `main`, [CI](.github/workflows/ci.yml) runs the tests, scans the Git history for secrets (gitleaks), builds the image, creates a CycloneDX SBOM, scans for vulnerabilities (Trivy), smoke tests the image and only then publishes it as `ghcr.io/<owner>/<repository>:sha-<commit>`. Pull requests run the same checks without publishing. The SBOM, the vulnerability report and the smoke test output are attached to each run as the `reports` artifact.

To release a commit whose CI run has passed, push a version tag. The [release workflow](.github/workflows/release.yml) adds the version to the existing image without rebuilding it:

```bash
git tag v0.1.0
git push origin v0.1.0
```

Secrets: none are stored in the repository. `npm run init-env` generates local ones into the ignored `.env`; publishing uses the short-lived `GITHUB_TOKEN`. Reasons for these choices: [ADR 0003](docs/adr/0003-artifacts-and-supply-chain.md).

## Settings

Worker (environment variables):

| Variable | Default | Meaning |
|---|---|---|
| `CHECK_CONCURRENCY` | 10 | checks running at the same time |
| `REQUEST_TIMEOUT_MS` | 5000 | timeout of checks and webhooks |
| `DELIVERY_MAX_ATTEMPTS` | 5 | attempts before `dead` |
| `DELIVERY_RETRY_BASE_SECONDS` | 5 | delay before the first retry |

Compose (shell or `.env`): `API_PORT` (default 3000), `DEMO_PORT` (default 4000).

## Known limitations

- If `CHECK_CONCURRENCY` targets of one worker stop responding at the same time, other checks wait until the timeout expires.
- A `dead` `opened` notification holds back the `resolved` notification of the incident until it is retried manually.
- The server calls the given URLs itself (SSRF risk). The system is designed for a single token-protected operator; internal addresses are not filtered.
- Delivery is at-least-once; the receiver can filter duplicates using the `Idempotency-Key` header.
- The `checks` table grows without limit; there is no retention rule yet.

## Remaining work

- [ ] image signing and provenance
- [ ] Kubernetes manifests, staging and production environments, rollback
- [ ] GitOps (Argo CD)
- [ ] IaC / cluster creation
- [ ] metrics, log collection, dashboard, SLI/SLO
- [ ] database backup and restore, tested recovery report
