import { transaction, type Pool } from './db.ts';
import { describeError } from './errors.ts';
import { evaluateCheck } from './rules.ts';

export interface DueMonitor {
  id: number;
  url: string;
  /** Seconds between the scheduled time of the check and the moment it was claimed. */
  lagSeconds: number;
}

export interface CheckResult {
  ok: boolean;
  statusCode: number | null;
  error: string | null;
  latencyMs: number;
}

/** Claims due monitors. SKIP LOCKED lets several workers run side by side. */
export async function claimDueMonitors(pool: Pool, limit: number, skipIds: number[] = []): Promise<DueMonitor[]> {
  const { rows } = await pool.query<DueMonitor>(
    `WITH due AS (
       SELECT id, next_check_at FROM monitors WHERE next_check_at <= now() AND id <> ALL($2::int[])
       ORDER BY next_check_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     UPDATE monitors m SET next_check_at = now() + make_interval(secs => m.interval_seconds)
     FROM due WHERE m.id = due.id
     RETURNING m.id, m.url, extract(epoch FROM now() - due.next_check_at)::float8 AS "lagSeconds"`,
    [limit, skipIds],
  );
  return rows;
}

export async function probe(url: string, timeoutMs: number): Promise<CheckResult> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    await response.body?.cancel();
    return { ok: response.ok, statusCode: response.status, error: null, latencyMs: elapsed() };
  } catch (err) {
    return { ok: false, statusCode: null, error: describeError(err), latencyMs: elapsed() };
  }
}

/** Stores a result and, atomically, any incident change and its notification. */
export async function recordCheck(pool: Pool, monitorId: number, result: CheckResult): Promise<void> {
  await transaction(pool, async (client) => {
    const monitor = (
      await client.query('SELECT * FROM monitors WHERE id = $1 FOR UPDATE', [monitorId])
    ).rows[0];
    if (!monitor) return; // deleted while it was being checked

    await client.query(
      'INSERT INTO checks (monitor_id, ok, status_code, error, latency_ms) VALUES ($1, $2, $3, $4, $5)',
      [monitorId, result.ok, result.statusCode, result.error, result.latencyMs],
    );
    const open = (
      await client.query('SELECT id FROM incidents WHERE monitor_id = $1 AND resolved_at IS NULL', [monitorId])
    ).rows[0];
    const { failures, action } = evaluateCheck(
      result.ok, monitor.consecutive_failures, monitor.failure_threshold, Boolean(open),
    );
    await client.query('UPDATE monitors SET consecutive_failures = $2 WHERE id = $1', [monitorId, failures]);
    if (action === 'none') return;

    const incident = (
      action === 'open'
        ? await client.query('INSERT INTO incidents (monitor_id) VALUES ($1) RETURNING *', [monitorId])
        : await client.query('UPDATE incidents SET resolved_at = now() WHERE id = $1 RETURNING *', [open.id])
    ).rows[0];
    const event = action === 'open' ? 'incident.opened' : 'incident.resolved';
    const payload = {
      event,
      incidentId: incident.id,
      monitor: { id: monitor.id, name: monitor.name, url: monitor.url },
      openedAt: incident.opened_at,
      resolvedAt: incident.resolved_at,
    };
    await client.query(
      'INSERT INTO deliveries (incident_id, event, url, payload) VALUES ($1, $2, $3, $4)',
      [incident.id, event, monitor.webhook_url, payload],
    );
  });
}
