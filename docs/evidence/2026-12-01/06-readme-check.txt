# Following the README in a clean copy (2026-12-01)
This is a written summary of a manual check, not a raw command log.

Setup: a copy of the repository files without .env, node_modules or data volume, in an empty folder.
Ports 3000 and 4000 were already used by another stack on the machine, so the documented override was used:
API_PORT=13000 DEMO_PORT=14000

Quick start (README, bash):
- npm ci: 65 packages installed
- npm run init-env: .env created
- docker compose up -d --build --wait: all services healthy, migrate exited with 0
- curl http://localhost:13000/readyz: {"status":"ready"}

User flows 1 and 2 (README bash blocks, ports substituted): monitor created (id 1); after about 22 seconds an incident
was open and the webhook receiver had incident.opened; after the repair the incident got a resolved_at time.
User flow 3: after the receiver was brought back, all notifications were delivered in order
(incident.opened, incident.resolved, incident.opened, incident.resolved). The dead-letter path was not reached in this
manual run because the receiver came back before the 5th attempt; it is covered by npm run smoke.
The retry request itself was accepted by the API (HTTP 409 "delivery not found or not dead" for a delivery that was not dead).

npm run smoke (ports from the environment): SMOKE TEST PASSED, including the dead letter and the manual retry.
npm run smoke reads API_PORT and DEMO_PORT from .env too: the run started against the ports in .env without environment variables.

Findings:
- The first manual attempt returned "unauthorized": the test script had not exported the token; not a README defect.
- The README said a notification becomes dead about 75 seconds after the incident opened and was ambiguous about the
  total time; it now says roughly 90 seconds after the outage started.

Cleanup: the test stack and its volume were removed.
