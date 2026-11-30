import { setTimeout as sleep } from 'node:timers/promises';

export interface SchedulerOptions<T> {
  limit: number;
  idleMs: number;
  signal: AbortSignal;
  /** Returns at most `free` new items; `running` lists those still in progress. */
  claim: (free: number, running: T[]) => Promise<T[]>;
  run: (item: T) => Promise<void>;
  onError: (err: unknown) => void;
}

/**
 * Keeps up to `limit` items running and refills each slot as soon as it frees up,
 * so one slow item does not hold back the others. After an abort it claims
 * nothing new and resolves only when every running item has settled.
 */
export async function runScheduler<T>(options: SchedulerOptions<T>): Promise<void> {
  const { limit, idleMs, signal, claim, run, onError } = options;
  const running = new Map<Promise<void>, T>();

  while (!signal.aborted) {
    const free = limit - running.size;
    if (free === 0) {
      await Promise.race(running.keys());
      continue;
    }
    let items: T[] = [];
    try {
      items = await claim(free, [...running.values()]);
    } catch (err) {
      onError(err); // e.g. database outage: retried after the idle delay
    }
    for (const item of items) {
      const task: Promise<void> = Promise.resolve()
        .then(() => run(item))
        .catch(onError)
        .finally(() => running.delete(task));
      running.set(task, item);
    }
    if (items.length === 0) await sleep(idleMs, undefined, { signal }).catch(() => {});
  }
  await Promise.all(running.keys()); // none of these can reject
}
