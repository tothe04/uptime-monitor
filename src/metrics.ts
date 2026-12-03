import { createServer, type Server } from 'node:http';
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import type { Pool } from './db.ts';

function createRegistry(): Registry {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  return registry;
}

export function createApiMetrics() {
  const registry = createRegistry();
  const requests = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'Duration of HTTP requests handled by the API.',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  });
  return { registry, requests };
}
export type ApiMetrics = ReturnType<typeof createApiMetrics>;

export function createWorkerMetrics(pool: Pool) {
  const registry = createRegistry();
  const registers = [registry];

  const checks = new Counter({ name: 'monitor_checks_total', help: 'Recorded checks.', labelNames: ['result'], registers });
  const checkErrors = new Counter({ name: 'monitor_check_errors_total', help: 'Checks that could not be claimed or recorded.', registers });
  const checkDuration = new Histogram({
    name: 'monitor_check_duration_seconds', help: 'Time the monitored target took to answer.',
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10], registers,
  });
  const checkLag = new Histogram({
    name: 'monitor_check_lag_seconds', help: 'How long after its scheduled time a check started.',
    buckets: [0.5, 1, 2, 5, 10, 30, 60, 300], registers,
  });
  const deliveries = new Counter({ name: 'monitor_deliveries_total', help: 'Notification attempts by outcome.', labelNames: ['outcome'], registers });
  const deliveryAge = new Histogram({
    name: 'monitor_delivery_age_seconds', help: 'Time from the creation of a notification to its delivery.',
    buckets: [1, 5, 15, 30, 60, 120, 300, 900], registers,
  });
  // Start the series at zero, so that rates and ratios exist before the first event.
  for (const result of ['ok', 'failed']) checks.inc({ result }, 0);
  for (const outcome of ['delivered', 'retry', 'dead']) deliveries.inc({ outcome }, 0);

  // State of the whole system, read from the database at every scrape. Every worker reports the same values.
  const databaseUp = new Gauge({ name: 'monitor_database_up', help: '1 if the worker can query the database.', registers });
  const monitors = new Gauge({ name: 'monitor_monitors', help: 'Configured monitors.', registers });
  const openIncidents = new Gauge({ name: 'monitor_open_incidents', help: 'Incidents not yet resolved.', registers });
  const pending = new Gauge({ name: 'monitor_deliveries_pending', help: 'Notifications waiting to be delivered.', registers });
  const dead = new Gauge({ name: 'monitor_deliveries_dead', help: 'Notifications given up on, waiting for a manual retry.', registers });
  const oldestPending = new Gauge({ name: 'monitor_oldest_pending_delivery_age_seconds', help: 'Age of the oldest pending notification.', registers });
  const overdue = new Gauge({ name: 'monitor_scheduler_overdue_seconds', help: 'How far the most overdue check is behind its schedule.', registers });

  async function refresh(): Promise<void> {
    try {
      const { rows } = await pool.query(`SELECT
        (SELECT count(*) FROM monitors)::int AS monitors,
        (SELECT count(*) FROM incidents WHERE resolved_at IS NULL)::int AS open_incidents,
        (SELECT count(*) FROM deliveries WHERE status = 'pending')::int AS pending,
        (SELECT count(*) FROM deliveries WHERE status = 'dead')::int AS dead,
        (SELECT coalesce(extract(epoch FROM now() - min(created_at)), 0) FROM deliveries WHERE status = 'pending')::float8 AS oldest_pending,
        (SELECT greatest(coalesce(extract(epoch FROM now() - min(next_check_at)), 0), 0) FROM monitors)::float8 AS overdue`);
      const row = rows[0];
      databaseUp.set(1);
      monitors.set(row.monitors);
      openIncidents.set(row.open_incidents);
      pending.set(row.pending);
      dead.set(row.dead);
      oldestPending.set(row.oldest_pending);
      overdue.set(row.overdue);
    } catch {
      databaseUp.set(0); // the rest of the metrics must stay readable during a database outage
    }
  }

  return { registry, refresh, checks, checkErrors, checkDuration, checkLag, deliveries, deliveryAge };
}

/** Metrics and liveness on a separate port, which is not published outside the cluster. */
export function startOpsServer(options: {
  port: number;
  registry: Registry;
  healthy?: () => boolean;
  beforeScrape?: () => Promise<void>;
}): Server {
  const { port, registry, healthy = () => true, beforeScrape } = options;
  return createServer(async (request, response) => {
    try {
      if (request.url === '/metrics') {
        await beforeScrape?.();
        const body = await registry.metrics();
        response.writeHead(200, { 'content-type': registry.contentType }).end(body);
      } else if (request.url === '/healthz') {
        response.writeHead(healthy() ? 200 : 503).end();
      } else {
        response.writeHead(404).end();
      }
    } catch {
      response.writeHead(500).end();
    }
  }).listen(port, '0.0.0.0');
}

/** Liveness of loops: unhealthy if any of them has not come round for `maxSilenceMs`. */
export function createHeartbeat(names: string[], maxSilenceMs: number, now: () => number = Date.now) {
  const last = new Map(names.map((name) => [name, now()]));
  return {
    beat: (name: string) => void last.set(name, now()),
    healthy: () => [...last.values()].every((time) => now() - time < maxSilenceMs),
  };
}
