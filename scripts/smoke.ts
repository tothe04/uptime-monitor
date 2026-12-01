// Plays the three documented user flows against the running Compose environment.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

// Settings come from the environment or from .env, which Docker Compose reads as well.
const dotenv = existsSync('.env') ? readFileSync('.env', 'utf8') : '';
const setting = (name: string) => process.env[name] ?? new RegExp(`^${name}=(.+)$`, 'm').exec(dotenv)?.[1];
const api = process.env.API_URL ?? `http://127.0.0.1:${setting('API_PORT') ?? 3000}`;
const demo = process.env.DEMO_URL ?? `http://127.0.0.1:${setting('DEMO_PORT') ?? 4000}`;
const token = setting('API_TOKEN');
assert.ok(token, 'API_TOKEN is missing');

const step = (message: string) => console.log(`${new Date().toISOString()} ${message}`);

async function call<T = any>(url: string, method = 'GET', body?: unknown, expected = 200): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: {
      authorization: url.startsWith(api) ? `Bearer ${token}` : '',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, expected, `${method} ${url}`);
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

async function waitFor<T>(what: string, read: () => Promise<T | undefined>, timeoutMs = 120_000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await read();
    if (value) {
      step(`  ${what} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
      return value;
    }
    await sleep(500);
  }
  throw new Error(`Timed out waiting for: ${what}`);
}

await call(`${demo}/service/up`, 'POST');
await call(`${demo}/webhook/up`, 'POST');

step('Flow 1: create a monitor');
await call(`${api}/readyz`);
const build = await call(`${api}/version`);
step(`  version ${build.version}, revision ${build.revision}`);
if (process.env.EXPECTED_REVISION) assert.equal(build.revision, process.env.EXPECTED_REVISION);
const monitor = await call(`${api}/api/monitors`, 'POST', {
  name: 'smoke', url: 'http://demo-target:4000/service',
  webhookUrl: 'http://demo-target:4000/webhook', intervalSeconds: 5,
}, 201);

const incidents = async () =>
  (await call<any[]>(`${api}/api/incidents`)).filter((i) => i.monitor_id === monitor.id);
const delivery = async (incidentId: number, event: string) =>
  (await call<any[]>(`${api}/api/deliveries`)).find((d) => d.incident_id === incidentId && d.event === event);
const received = async (incidentId: number) =>
  (await call<any[]>(`${demo}/webhook`)).filter((e) => e.incidentId === incidentId).map((e) => e.event);
const openIncident = () => waitFor('incident opened', async () => (await incidents()).find((i) => !i.resolved_at));
const resolved = (id: number) =>
  waitFor('incident resolved', async () => (await incidents()).find((i) => i.id === id && i.resolved_at));
const delivered = (id: number, event: string) =>
  waitFor(`${event} delivered`, async () => (await delivery(id, event))?.status === 'delivered');

try {
  await waitFor('first successful check', async () =>
    (await call<any[]>(`${api}/api/monitors/${monitor.id}/checks`)).some((c) => c.ok));

  step('Flow 2: outage, notification, recovery');
  await call(`${demo}/service/down`, 'POST');
  const first = await openIncident();
  await delivered(first.id, 'incident.opened');
  await call(`${demo}/service/up`, 'POST');
  await resolved(first.id);
  await delivered(first.id, 'incident.resolved');
  assert.deepEqual(await received(first.id), ['incident.opened', 'incident.resolved']);

  step('Flow 3: webhook receiver down, dead letter, manual retry');
  await call(`${demo}/webhook/down`, 'POST');
  await call(`${demo}/service/down`, 'POST');
  const second = await openIncident();
  const dead = await waitFor('incident.opened is dead', async () => {
    const d = await delivery(second.id, 'incident.opened');
    return d?.status === 'dead' ? d : undefined;
  });
  step(`  attempts: ${dead.attempts}, last error: ${dead.last_error}`);
  await call(`${demo}/service/up`, 'POST');
  await resolved(second.id);
  await call(`${demo}/webhook/up`, 'POST');
  await sleep(3000);
  assert.equal((await delivery(second.id, 'incident.resolved')).status, 'pending');
  assert.deepEqual(await received(second.id), []);
  step('  incident.resolved is held back behind the dead incident.opened');
  await call(`${api}/api/deliveries/${dead.id}/retry`, 'POST');
  await delivered(second.id, 'incident.resolved');
  assert.deepEqual(await received(second.id), ['incident.opened', 'incident.resolved']);
  step('  received in order: incident.opened, incident.resolved');
  step('SMOKE TEST PASSED');
} finally {
  await call(`${demo}/service/up`, 'POST');
  await call(`${demo}/webhook/up`, 'POST');
  await call(`${api}/api/monitors/${monitor.id}`, 'DELETE', undefined, 204);
}
