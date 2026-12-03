# User flows by hand

`npm run smoke` plays these three flows automatically. Here they are step by step against the Compose environment (see the [README](../README.md#quick-start)), for a POSIX shell and for PowerShell. Preparation (the token comes from `.env`):

```bash
TOKEN=$(grep '^API_TOKEN=' .env | cut -d= -f2)
```

```powershell
$token = (Get-Content .env | Select-String '^API_TOKEN=').Line.Split('=')[1]
$h = @{ Authorization = "Bearer $token" }
```

## 1. Create a monitor

The URLs use the Compose service name `demo-target`, because the worker runs inside the Compose network. Checks run every 5 seconds here.

```bash
curl -s -X POST http://localhost:3000/api/monitors -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"demo","url":"http://demo-target:4000/service","webhookUrl":"http://demo-target:4000/webhook","intervalSeconds":5}'
```

```powershell
$body = @{ name = 'demo'; url = 'http://demo-target:4000/service'; webhookUrl = 'http://demo-target:4000/webhook'; intervalSeconds = 5 } | ConvertTo-Json
Invoke-RestMethod http://localhost:3000/api/monitors -Method Post -Headers $h -ContentType 'application/json' -Body $body
```

## 2. Outage, incident, notification, recovery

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

## 3. Failure and recovery: unreachable webhook receiver

Make the receiver fail, then cause a new outage:

```bash
curl -s -X POST http://localhost:4000/webhook/down
curl -s -X POST http://localhost:4000/service/down
```

```powershell
Invoke-RestMethod http://localhost:4000/webhook/down -Method Post
Invoke-RestMethod http://localhost:4000/service/down -Method Post
```

Delivery is retried with exponential backoff (5, 10, 20, 40 s) and becomes `dead` after the 5th failed attempt, roughly 90 seconds after the outage started (before that the status is still `pending`). The `resolved` notification of the same incident stays `pending` until `opened` has been delivered. Recovery: bring the receiver back, look up the `dead` notification, and re-queue it (here its id is `1`):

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
