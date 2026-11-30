# uptime-monitor

Service monitoring and incident handling: it checks URLs, opens an incident when one keeps failing, and sends webhook notifications.

## Architecture

```
client ──► api (Fastify) ──► PostgreSQL ◄── worker ──► monitored URLs
                                               └─────► webhook receiver
```

Decisions: [docs/adr](docs/adr). AI usage: [docs/ai-usage.md](docs/ai-usage.md).

## Running locally

Requirements: Node.js 24+, Docker Compose.

```powershell
npm ci
```

```powershell
npm run init-env
```

```powershell
docker compose up -d --build --wait
```

The API is available at `http://localhost:3000`, the demo target service at `http://localhost:4000`.

## User flows

Preparation (the token comes from the `.env` file):

```powershell
$token = (Get-Content .env | Select-String '^API_TOKEN=').Line.Split('=')[1]
$h = @{ Authorization = "Bearer $token" }
```

### 1. Create a monitor

```powershell
$body = @{ name = 'demo'; url = 'http://demo-target:4000/service'; webhookUrl = 'http://demo-target:4000/webhook'; intervalSeconds = 5 } | ConvertTo-Json
Invoke-RestMethod http://localhost:3000/api/monitors -Method Post -Headers $h -ContentType 'application/json' -Body $body
```

### 2. Outage, incident, notification, recovery

```powershell
Invoke-RestMethod http://localhost:4000/service/down -Method Post
```

After about 15 seconds (3 failed checks):

```powershell
Invoke-RestMethod http://localhost:3000/api/incidents -Headers $h
Invoke-RestMethod http://localhost:4000/webhook
```

```powershell
Invoke-RestMethod http://localhost:4000/service/up -Method Post
```

### 3. Failure path: unreachable webhook receiver

```powershell
Invoke-RestMethod http://localhost:4000/webhook/down -Method Post
```

Then cause a new outage (`/service/down`). Delivery is retried with exponential backoff (5, 10, 20, 40 s) and becomes `dead` after the 5th failed attempt. The `resolved` notification of the same incident stays `pending` until `opened` has been delivered. Recovery:

```powershell
Invoke-RestMethod http://localhost:4000/webhook/up -Method Post
Invoke-RestMethod http://localhost:3000/api/deliveries -Headers $h
```

Retry using the id of the `dead` notification (here `1`):

```powershell
Invoke-RestMethod http://localhost:3000/api/deliveries/1/retry -Method Post -Headers $h -ContentType 'application/json' -Body '{}'
```

## API

| Method and path | Description |
|---|---|
| `GET /healthz`, `GET /readyz` | liveness and readiness (no token) |
| `POST /api/monitors`, `GET /api/monitors`, `DELETE /api/monitors/:id` | monitors |
| `GET /api/monitors/:id/checks` | last 50 checks |
| `GET /api/incidents` | incidents |
| `GET /api/deliveries`, `POST /api/deliveries/:id/retry` | notifications, retry |

## Verification

```powershell
npm run typecheck
```

```powershell
npm test
```

The integration tests need a disposable database because they **drop the `public` schema**. As a safeguard they run only against a database whose name ends with `_test`:

```powershell
docker run -d --name monitor-test-db -e POSTGRES_PASSWORD=test-only -e POSTGRES_DB=monitor_test -p 127.0.0.1:5433:5432 postgres:17-alpine
```

```powershell
$env:TEST_DATABASE_URL = 'postgres://postgres:test-only@127.0.0.1:5433/monitor_test'; npm run test:integration
```

The worker SIGTERM test is skipped on Windows (the signal cannot be sent to a child process); it runs on Linux and in CI.

Remove the test database:

```powershell
docker rm -f -v monitor-test-db
```

Play the three flows against the running Compose environment (the monitor it creates is deleted at the end):

```powershell
npm run smoke
```

Recorded results: [docs/evidence](docs/evidence).

## Settings (worker)

| Variable | Default | Meaning |
|---|---|---|
| `CHECK_CONCURRENCY` | 10 | checks running at the same time |
| `REQUEST_TIMEOUT_MS` | 5000 | timeout of checks and webhooks |
| `DELIVERY_MAX_ATTEMPTS` | 5 | attempts before `dead` |
| `DELIVERY_RETRY_BASE_SECONDS` | 5 | delay before the first retry |

## Known limitations

- If `CHECK_CONCURRENCY` targets of one worker stop responding at the same time, other checks wait until the timeout expires.
- A `dead` `opened` notification holds back the `resolved` notification of the incident until it is retried manually.
- The server calls the given URLs itself (SSRF risk). The system is designed for a single token-protected operator; internal addresses are not filtered.
- Delivery is at-least-once; the receiver can filter duplicates using the `Idempotency-Key` header.
- The `checks` table grows without limit; there is no retention rule yet.

## Remaining work

- [ ] artifact publishing (GHCR), Trivy, SBOM, secret scanning
- [ ] Kubernetes manifests, staging and production environments, rollback
- [ ] GitOps (Argo CD)
- [ ] IaC / cluster creation
- [ ] metrics, log collection, dashboard, SLI/SLO
- [ ] database backup and restore, tested recovery report
