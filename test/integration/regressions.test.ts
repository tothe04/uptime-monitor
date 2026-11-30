// Regression tests. Needs a disposable PostgreSQL database: its public schema is wiped.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { probe, recordCheck } from '../../src/checker.ts';
import { required } from '../../src/config.ts';
import { createPool } from '../../src/db.ts';
import { deliverNext } from '../../src/notifier.ts';
import { resetTestDatabase } from '../support/test-database.ts';

const databaseUrl = required('TEST_DATABASE_URL');
const pool = createPool(databaseUrl);
await resetTestDatabase(pool); // before any hook can touch the data
const options = { timeoutMs: 1000, maxAttempts: 1, retryBaseSeconds: 60 };
const workerPath = fileURLToPath(new URL('../../src/worker.ts', import.meta.url));

let webhookStatus = 200;
let events: string[] = [];
let slowRequests = 0;
const target = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    if (req.method === 'POST') {
      if (webhookStatus === 200) events.push(JSON.parse(body).event);
      return res.writeHead(webhookStatus).end();
    }
    if (req.url === '/hang') return; // never answers
    if (req.url === '/slow') {
      slowRequests++;
      return setTimeout(() => res.writeHead(200).end(), 1500);
    }
    res.writeHead(200).end();
  });
});
let base = '';
let worker: ChildProcess | undefined;

before(async () => {
  await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
});
beforeEach(async () => {
  await pool.query('TRUNCATE monitors CASCADE');
  webhookStatus = 200;
  events = [];
  slowRequests = 0;
});
after(async () => {
  target.closeAllConnections();
  target.close();
  await pool.end();
});

async function addMonitor(path: string): Promise<number> {
  const { rows } = await pool.query(
    `INSERT INTO monitors (name, url, webhook_url, interval_seconds, failure_threshold, next_check_at)
     VALUES ($1, $2, $3, 60, 1, clock_timestamp()) RETURNING id`,
    [path, `${base}${path}`, `${base}/webhook`],
  );
  return rows[0].id;
}

function startWorker(timeoutMs: number): ChildProcess {
  worker = spawn(process.execPath, [workerPath], {
    env: { ...process.env, DATABASE_URL: databaseUrl, REQUEST_TIMEOUT_MS: String(timeoutMs) },
    stdio: 'ignore',
  });
  return worker;
}

async function stopWorker(signal: NodeJS.Signals): Promise<void> {
  if (!worker || worker.exitCode !== null || worker.signalCode !== null) return;
  const exited = once(worker, 'exit');
  worker.kill(signal);
  await exited;
}

async function waitFor(condition: () => Promise<boolean> | boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return true;
    await sleep(50);
  }
  return false;
}

test('"resolved" is held back while "opened" is dead-lettered', async () => {
  const id = await addMonitor('/service');
  const result = { statusCode: null, error: null, latencyMs: 1 };
  await recordCheck(pool, id, { ...result, ok: false });
  webhookStatus = 503;
  await deliverNext(pool, options); // maxAttempts 1: "opened" is now dead
  webhookStatus = 200;
  await recordCheck(pool, id, { ...result, ok: true });
  while (await deliverNext(pool, options));
  assert.deepEqual(events, [], '"resolved" must not overtake the dead "opened"');

  await pool.query(`UPDATE deliveries SET status = 'pending', attempts = 0, next_attempt_at = now() WHERE status = 'dead'`);
  while (await deliverNext(pool, options));
  assert.deepEqual(events, ['incident.opened', 'incident.resolved']);
});

test('a failed probe reports the underlying network error', async () => {
  const closed = createServer();
  await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
  const { port } = closed.address() as AddressInfo;
  await new Promise((resolve) => closed.close(resolve));

  const result = await probe(`http://127.0.0.1:${port}/`, 1000);
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /ECONNREFUSED/);
});

test('a hanging target does not delay checks of other monitors', async (t) => {
  await addMonitor('/hang');
  for (let i = 0; i < 20; i++) await addMonitor(`/fast-${i}`);
  const started = Date.now();
  startWorker(5000);
  try {
    const done = await waitFor(async () => {
      const { rows } = await pool.query('SELECT count(*)::int AS n FROM checks WHERE ok');
      return rows[0].n === 20;
    }, 3500);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM checks WHERE ok');
    t.diagnostic(`${rows[0].n}/20 healthy monitors checked after ${Date.now() - started} ms`);
    assert.ok(done, `only ${rows[0].n}/20 healthy monitors were checked within 3.5 s`);
  } finally {
    await stopWorker('SIGKILL');
  }
});

test(
  'shutdown waits for running checks even after another check failed',
  { skip: process.platform === 'win32' && 'Windows cannot deliver SIGTERM to a child process' },
  async () => {
    const broken = await addMonitor('/broken');
    const slow = await addMonitor('/slow');
    // Make storing the result of one monitor fail.
    await pool.query(`
      CREATE FUNCTION reject_check() RETURNS trigger LANGUAGE plpgsql AS
        'BEGIN IF NEW.monitor_id = ${broken} THEN RAISE EXCEPTION ''injected failure''; END IF; RETURN NEW; END';
      CREATE TRIGGER reject_check BEFORE INSERT ON checks FOR EACH ROW EXECUTE FUNCTION reject_check()`);
    const child = startWorker(5000);
    try {
      assert.ok(await waitFor(() => slowRequests === 1, 5000), 'slow check did not start');
      await sleep(300);
      await stopWorker('SIGTERM');
      assert.equal(child.exitCode, 0);
      const { rows } = await pool.query('SELECT ok FROM checks WHERE monitor_id = $1', [slow]);
      assert.equal(rows.length, 1, 'the running check was lost during shutdown');
    } finally {
      await stopWorker('SIGKILL');
      await pool.query('DROP TRIGGER reject_check ON checks; DROP FUNCTION reject_check()');
    }
  },
);
