# 0001: PostgreSQL as the work queue, without a separate message broker

## Context
Checks have to be scheduled, and notifications must not be lost even when something fails. One person develops and operates the system.

## Decision
Due monitors and notifications are taken from PostgreSQL tables with `FOR UPDATE SKIP LOCKED`. A notification is written to the `deliveries` (outbox) table in the same transaction as the incident change.

## Consequences
- Only one data store has to be deployed, backed up and restored.
- An incident and its notification cannot diverge.
- Several workers can run in parallel.
- Sending uses a time-based lease, so it is at-least-once: duplicates can occur.
- A check can be lost if the worker dies while running it; it is made up in the next interval.
- Under heavy load the polling queue may become a limit; at that point a broker is worth introducing.
