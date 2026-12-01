// Needs a disposable PostgreSQL database: its public schema is wiped.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import { buildApp } from '../../src/api.ts';
import { claimDueMonitors, probe, recordCheck } from '../../src/checker.ts';
import { required } from '../../src/config.ts';
import { createPool } from '../../src/db.ts';
import { deliverNext } from '../../src/notifier.ts';
import { resetTestDatabase } from '../support/test-database.ts';

const pool = createPool(required('TEST_DATABASE_URL'));
await resetTestDatabase(pool); // before any hook can touch the data
const token = 'test-token-not-a-secret';
const app = buildApp(pool, token, false);
const headers = { authorization: `Bearer ${token}` };
const options = { timeoutMs: 1000, maxAttempts: 2, retryBaseSeconds: 60 };

let serviceStatus = 200;
let webhookStatus = 200;
let events: string[] = [];
const target = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    if (req.method !== 'POST') return res.writeHead(serviceStatus).end();
    if (webhookStatus === 200) events.push(JSON.parse(body).event);
    res.writeHead(webhookStatus).end();
  });
});
let base = '';

before(async () => {
  await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
});
beforeEach(async () => {
  await pool.query('TRUNCATE monitors CASCADE');
  serviceStatus = webhookStatus = 200;
  events = [];
});
after(async () => {
  target.close();
  await app.close();
  await pool.end();
});

async function createMonitor(): Promise<number> {
  const response = await app.inject({
    method: 'POST', url: '/api/monitors', headers,
    payload: { name: 'demo', url: `${base}/service`, webhookUrl: `${base}/webhook`, failureThreshold: 2 },
  });
  assert.equal(response.statusCode, 201);
  return response.json().id;
}

async function check(id: number): Promise<void> {
  await recordCheck(pool, id, await probe(`${base}/service`, 1000));
}

const deliveries = async () => (await app.inject({ url: '/api/deliveries', headers })).json();
const makeDue = () => pool.query('UPDATE deliveries SET next_attempt_at = now()');

test('reports the running version without a token', async () => {
  const response = await app.inject({ url: '/version' });
  assert.equal(response.statusCode, 200);
  assert.match(response.json().version, /^\d+\.\d+\.\d+/);
  assert.ok(response.json().revision);
});

test('rejects missing token and invalid input', async () => {
  assert.equal((await app.inject({ url: '/api/monitors' })).statusCode, 401);
  const bad = await app.inject({
    method: 'POST', url: '/api/monitors', headers,
    payload: { name: 'x', url: 'file:///etc/passwd', webhookUrl: `${base}/webhook` },
  });
  assert.equal(bad.statusCode, 400);
});

test('a due monitor is claimed once per interval', async () => {
  const id = await createMonitor();
  assert.deepEqual((await claimDueMonitors(pool, 10)).map((m) => m.id), [id]);
  assert.deepEqual(await claimDueMonitors(pool, 10), []);
});

test('outage opens one incident, recovery resolves it, both are notified', async () => {
  const id = await createMonitor();
  serviceStatus = 500;
  for (let i = 0; i < 3; i++) await check(id);
  serviceStatus = 200;
  await check(id);
  while (await deliverNext(pool, options));

  const incidents = (await app.inject({ url: '/api/incidents', headers })).json();
  assert.equal(incidents.length, 1);
  assert.ok(incidents[0].resolved_at);
  assert.deepEqual(events, ['incident.opened', 'incident.resolved']);
});

test('failed webhook is retried, dead-lettered, and can be re-queued', async () => {
  const id = await createMonitor();
  serviceStatus = 500;
  webhookStatus = 503;
  await check(id);
  await check(id);

  assert.equal(await deliverNext(pool, options), true);
  assert.equal((await deliveries())[0].status, 'pending');
  assert.equal(await deliverNext(pool, options), false, 'backoff not yet elapsed');
  await makeDue();
  await deliverNext(pool, options);
  const [dead] = await deliveries();
  assert.equal(dead.status, 'dead');
  assert.equal(dead.last_error, 'HTTP 503');

  webhookStatus = 200;
  const retry = await app.inject({ method: 'POST', url: `/api/deliveries/${dead.id}/retry`, headers });
  assert.equal(retry.statusCode, 200);
  await deliverNext(pool, options);
  assert.equal((await deliveries())[0].status, 'delivered');
  assert.deepEqual(events, ['incident.opened']);
});
