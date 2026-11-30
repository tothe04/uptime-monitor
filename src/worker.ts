import { setTimeout as sleep } from 'node:timers/promises';
import { claimDueMonitors, probe, recordCheck, type DueMonitor } from './checker.ts';
import { intFromEnv, log, required } from './config.ts';
import { createPool } from './db.ts';
import { describeError } from './errors.ts';
import { deliverNext } from './notifier.ts';
import { runScheduler } from './scheduler.ts';

const pool = createPool(required('DATABASE_URL'));
const timeoutMs = intFromEnv('REQUEST_TIMEOUT_MS', 5000);
const delivery = {
  timeoutMs,
  maxAttempts: intFromEnv('DELIVERY_MAX_ATTEMPTS', 5),
  retryBaseSeconds: intFromEnv('DELIVERY_RETRY_BASE_SECONDS', 5),
};
const stop = new AbortController();
process.on('SIGTERM', () => stop.abort());
process.on('SIGINT', () => stop.abort());

/** Runs a step until shutdown; errors (e.g. database outage) are retried. */
async function loop(name: string, step: () => Promise<boolean>): Promise<void> {
  while (!stop.signal.aborted) {
    let busy = false;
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
  claim: (free, running) => claimDueMonitors(pool, free, running.map((m) => m.id)),
  run: async (m) => {
    const result = await probe(m.url, timeoutMs);
    await recordCheck(pool, m.id, result);
    log('info', 'check recorded', { monitorId: m.id, ...result });
  },
  onError: (err) => log('error', 'checks failed', { error: describeError(err) }),
});

log('info', 'worker started');
// Both finish their running work before the pool is closed.
await Promise.all([checks, loop('deliveries', () => deliverNext(pool, delivery))]);
await pool.end();
log('info', 'worker stopped');
