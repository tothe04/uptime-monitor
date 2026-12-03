import type { Pool } from './db.ts';
import { describeError } from './errors.ts';
import { retryDelaySeconds } from './rules.ts';

export interface DeliveryOptions {
  timeoutMs: number;
  maxAttempts: number;
  retryBaseSeconds: number;
  /** Called after every attempt, for metrics. */
  onAttempt?: (outcome: 'delivered' | 'retry' | 'dead', ageSeconds: number) => void;
}

/**
 * Sends one due notification (at-least-once). The claim is a time lease: if the
 * worker dies mid-send, the row becomes due again. Receivers can deduplicate on
 * the Idempotency-Key header. Returns false when nothing was due.
 */
export async function deliverNext(pool: Pool, options: DeliveryOptions): Promise<boolean> {
  const leaseSeconds = Math.ceil(options.timeoutMs / 1000) + 10;
  const { rows } = await pool.query(
    `UPDATE deliveries SET attempts = attempts + 1, next_attempt_at = now() + make_interval(secs => $1)
     WHERE id = (
       SELECT d.id FROM deliveries d
       WHERE d.status = 'pending' AND d.next_attempt_at <= now()
         -- "resolved" waits until "opened" of the same incident is delivered,
         -- also while "opened" is dead-lettered and awaits a manual retry
         AND NOT EXISTS (SELECT 1 FROM deliveries e
                         WHERE e.incident_id = d.incident_id AND e.id < d.id AND e.status <> 'delivered')
       ORDER BY d.next_attempt_at, d.id LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING *, extract(epoch FROM now() - created_at)::float8 AS age_seconds`,
    [leaseSeconds],
  );
  const delivery = rows[0];
  if (!delivery) return false;
  const started = performance.now();
  const age = () => delivery.age_seconds + (performance.now() - started) / 1000;

  try {
    const response = await fetch(delivery.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': `delivery-${delivery.id}` },
      body: JSON.stringify(delivery.payload),
      signal: AbortSignal.timeout(options.timeoutMs),
      redirect: 'manual',
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    await pool.query(
      `UPDATE deliveries SET status = 'delivered', delivered_at = now(), last_error = NULL WHERE id = $1`,
      [delivery.id],
    );
    options.onAttempt?.('delivered', age());
  } catch (err) {
    const delay = retryDelaySeconds(delivery.attempts, options.maxAttempts, options.retryBaseSeconds);
    await pool.query(
      `UPDATE deliveries SET status = $2, last_error = $3,
         next_attempt_at = now() + make_interval(secs => $4) WHERE id = $1`,
      [delivery.id, delay === null ? 'dead' : 'pending', describeError(err), delay ?? 0],
    );
    options.onAttempt?.(delay === null ? 'dead' : 'retry', age());
  }
  return true;
}
