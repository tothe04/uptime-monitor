import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { Pool } from '../../src/db.ts';
import { createHeartbeat, createWorkerMetrics, startOpsServer } from '../../src/metrics.ts';

test('a loop that stops coming round makes the worker unhealthy', () => {
  let time = 0;
  const heartbeat = createHeartbeat(['checks', 'deliveries'], 60_000, () => time);
  time = 59_000;
  assert.equal(heartbeat.healthy(), true);
  heartbeat.beat('checks');
  time = 61_000;
  assert.equal(heartbeat.healthy(), false, 'deliveries has been silent for too long');
  heartbeat.beat('deliveries');
  assert.equal(heartbeat.healthy(), true);
});

test('metrics stay readable and say so when the database is down', async () => {
  const pool = { query: async () => { throw new Error('down'); } } as unknown as Pool;
  const metrics = createWorkerMetrics(pool);
  let healthy = true;
  const server = startOpsServer({ port: 0, registry: metrics.registry, healthy: () => healthy, beforeScrape: metrics.refresh });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const body = await (await fetch(`${base}/metrics`)).text();
    assert.match(body, /^monitor_database_up 0$/m);
    assert.match(body, /^monitor_checks_total\{result="failed"\} 0$/m);
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    healthy = false;
    assert.equal((await fetch(`${base}/healthz`)).status, 503);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
