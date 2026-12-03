# Backup and restore

All state of the system is in one PostgreSQL database per environment (monitors, check history, incidents, notifications). Secrets are not part of it; they come from `.env` or from OpenTofu.

## Back up

```bash
node scripts/db.ts backup compose        # or: staging, production
```

The command prints the path of a new file in `backups/` (git-ignored; it contains the monitored URLs and webhook addresses, so treat it as sensitive). The system keeps running. The Kubernetes targets need `kubectl` and the kubeconfig written by `npm run cluster:up`.

## Restore

```bash
node scripts/db.ts restore staging backups/<file>.dump --yes
```

This **replaces all data** of the target with the content of the file, in one transaction: if anything fails, the database stays as it was. The application does not have to be stopped.

### After losing the database volume

1. Wait until the new, empty database pod is ready: `kubectl -n monitor-<environment> get pods`. The API is not ready as long as the tables are missing.
2. Restore the newest backup with the command above. The dump contains the schema, so no migration has to be run first.
3. Check: `curl <api>/readyz` answers 200, `GET /api/monitors` lists the monitors, and new checks appear.

If there is no backup, sync the Argo CD application again so that the migration job recreates the empty schema; monitors then have to be entered again.

## What can be lost and how long it takes

| | Value | Basis |
|---|---|---|
| Recovery point (data lost) | everything since the last backup | backups are taken by hand; there is no schedule yet |
| Recovery time | 21 s in the drill, for a tiny database | [drill](evidence/recovery/backup-restore-drill.txt): from deleting the volume until the API was ready again, with the commands already prepared |

The measured time does not include noticing the loss and deciding what to do, and it grows with the size of the check history.

CI repeats a backup, a destroyed schema and a restore on every run (in Compose), so a change that breaks restoring is noticed.

## Limits

- No scheduled backups, and the files stay on the machine that made them. For real use they would have to be taken automatically and copied elsewhere.
- Notifications that were delivered after the backup was taken can be sent again after a restore (delivery is at-least-once; receivers can filter by `Idempotency-Key`). Identifiers created after the backup are reused.
