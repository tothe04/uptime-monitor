import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { runScheduler } from '../../src/scheduler.ts';

/** Scheduler over a queue of numbers whose runs are finished by hand. */
function harness(queue: number[], limit: number) {
  const stop = new AbortController();
  const started: number[] = [];
  const errors: unknown[] = [];
  const finish = new Map<number, { ok: () => void; fail: (err: Error) => void }>();
  const done = runScheduler<number>({
    limit,
    idleMs: 1,
    signal: stop.signal,
    claim: async (free) => queue.splice(0, free),
    run: (item) =>
      new Promise<void>((ok, fail) => {
        started.push(item);
        finish.set(item, { ok, fail });
      }),
    onError: (err) => errors.push(err),
  });
  return { stop, started, errors, finish, done };
}

async function until(condition: () => boolean): Promise<void> {
  while (!condition()) await tick();
}

test('refills a free slot while another item is still running', { timeout: 2000 }, async () => {
  const h = harness([1, 2, 3], 2);
  await until(() => h.started.length === 2);
  h.finish.get(2)!.ok(); // 1 keeps running
  await until(() => h.started.length === 3);
  assert.deepEqual(h.started, [1, 2, 3]);
  h.stop.abort();
  h.finish.get(1)!.ok();
  h.finish.get(3)!.ok();
  await h.done;
});

test('after an abort waits for running items, even if one fails', { timeout: 2000 }, async () => {
  const h = harness([1, 2], 2);
  await until(() => h.started.length === 2);
  let resolved = false;
  void h.done.then(() => (resolved = true));
  h.stop.abort();
  h.finish.get(1)!.fail(new Error('boom'));
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(resolved, false);
  h.finish.get(2)!.ok();
  await h.done;
  assert.equal(h.errors.length, 1);
});
