import { setTimeout as sleep } from 'node:timers/promises';
import { claimDueMonitors, probe, recordCheck, type DueMonitor } from './checker.ts';
import { intFromEnv, log, required } from './config.ts';
import { createPool } from './db.ts';
import { describeError } from './errors.ts';
import { createHeartbeat, createWorkerMetrics, startOpsServer } from './metrics.ts';
import { deliverNext, type DeliveryOptions } from './notifier.ts';
import { runScheduler } from './scheduler.ts';

const pool = createPool(required('DATABASE_URL'));
const timeoutMs = intFromEnv('REQUEST_TIMEOUT_MS', 5000);
const metrics = createWorkerMetrics(pool);
// Both loops come round at least every few seconds, also during a database outage; silence means a hang.
const heartbeat = createHeartbeat(['checks', 'deliveries'], 60_000);
const delivery: DeliveryOptions = {
  timeoutMs,
  maxAttempts: intFromEnv('DELIVERY_MAX_ATTEMPTS', 5),
  retryBaseSeconds: intFromEnv('DELIVERY_RETRY_BASE_SECONDS', 5),
  onAttempt: (outcome, ageSeconds) => {
    metrics.deliveries.inc({ outcome });
    if (outcome === 'delivered') metrics.deliveryAge.observe(ageSeconds);
  },
};
const opsPort = intFromEnv('METRICS_PORT', 0);
const ops = opsPort
  ? startOpsServer({ port: opsPort, registry: metrics.registry, healthy: heartbeat.healthy, beforeScrape: metrics.refresh })
  : undefined;
const stop = new AbortController();
process.on('SIGTERM', () => stop.abort());
process.on('SIGINT', () => stop.abort());

/** Runs a step until shutdown; errors (e.g. database outage) are retried. */
async function loop(name: string, step: () => Promise<boolean>): Promise<void> {
  while (!stop.signal.aborted) {
    let busy = false;
    heartbeat.beat(name);
    try {
      busy = await step();
    } catch (err) {
      log('error', `${name} failed`, { error: describeError(err) });
    }
    if (!busy) await sleep(1000, undefined, { signal: stop.signal }).catch(() => {});
  }
}

const checks = runScheduler<DueMonitor>({
  limit: intFromEnv('CHECK_CONCURRENCY', 10),
  idleMs: 1000,
  signal: stop.signal,
  claim: (free, running) => {
    heartbeat.beat('checks');
    return claimDueMonitors(pool, free, running.map((m) => m.id));
  },
  run: async (m) => {
    metrics.checkLag.observe(m.lagSeconds);
    const result = await probe(m.url, timeoutMs);
    await recordCheck(pool, m.id, result);
    metrics.checks.inc({ result: result.ok ? 'ok' : 'failed' });
    metrics.checkDuration.observe(result.latencyMs / 1000);
    log('info', 'check recorded', { monitorId: m.id, ...result });
  },
  onError: (err) => {
    metrics.checkErrors.inc();
    log('error', 'checks failed', { error: describeError(err) });
  },
});

log('info', 'worker started');
// Both finish their running work before the pool is closed.
await Promise.all([checks, loop('deliveries', () => deliverNext(pool, delivery))]);
ops?.close();
await pool.end();
log('info', 'worker stopped');
