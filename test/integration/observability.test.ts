// Needs a disposable PostgreSQL database: its public schema is wiped.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { buildApp } from '../../src/api.ts';
import { claimDueMonitors, recordCheck } from '../../src/checker.ts';
import { required } from '../../src/config.ts';
import { createPool } from '../../src/db.ts';
import { createApiMetrics, createWorkerMetrics } from '../../src/metrics.ts';
import { deliverNext } from '../../src/notifier.ts';
import { resetTestDatabase } from '../support/test-database.ts';

const pool = createPool(required('TEST_DATABASE_URL'));
await resetTestDatabase(pool);
const webhook = createServer((req, res) => req.on('data', () => {}).on('end', () => res.writeHead(503).end()));
let url = '';

before(async () => {
  await new Promise<void>((resolve) => webhook.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(webhook.address() as AddressInfo).port}`;
});
after(async () => {
  webhook.close();
  await pool.end();
});

test('a claim reports how late the check is', async () => {
  await pool.query(
    `INSERT INTO monitors (name, url, webhook_url, interval_seconds, failure_threshold, next_check_at)
     VALUES ('late', $1, $1, 60, 1, now() - interval '30 seconds')`,
    [url],
  );
  const [claimed] = await claimDueMonitors(pool, 1);
  assert.ok(claimed!.lagSeconds >= 30 && claimed!.lagSeconds < 40, `lag was ${claimed!.lagSeconds}`);
});

test('system state and delivery outcomes appear in the worker metrics', async () => {
  const { rows } = await pool.query('SELECT id FROM monitors');
  await recordCheck(pool, rows[0].id, { ok: false, statusCode: 500, error: null, latencyMs: 3 });
  const outcomes: string[] = [];
  await deliverNext(pool, { timeoutMs: 1000, maxAttempts: 1, retryBaseSeconds: 1, onAttempt: (o) => outcomes.push(o) });
  assert.deepEqual(outcomes, ['dead']);

  const metrics = createWorkerMetrics(pool);
  await metrics.refresh();
  const body = await metrics.registry.metrics();
  for (const line of ['monitor_database_up 1', 'monitor_monitors 1', 'monitor_open_incidents 1',
    'monitor_deliveries_dead 1', 'monitor_deliveries_pending 0']) {
    assert.match(body, new RegExp(`^${line}$`, 'm'));
  }
});

test('the API records requests by route pattern, not by URL', async () => {
  const metrics = createApiMetrics();
  const app = buildApp(pool, 'test-token-not-a-secret', false, metrics);
  await app.inject({ url: '/api/monitors/12345/checks', headers: { authorization: 'Bearer test-token-not-a-secret' } });
  await app.inject({ url: '/nothing/here' });
  const body = await metrics.registry.metrics();
  assert.match(body, /http_request_duration_seconds_count\{method="GET",route="\/api\/monitors\/:id\/checks",status="200"\} 1/);
  assert.match(body, /route="unmatched",status="404"/);
  assert.doesNotMatch(body, /12345/);
  await app.close();
});
