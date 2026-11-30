import { readdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { log, required } from './config.ts';
import { createPool, transaction, type Pool } from './db.ts';

const directory = new URL('../migrations/', import.meta.url);

export async function migrate(pool: Pool): Promise<string[]> {
  const files = (await readdir(directory)).filter((f) => f.endsWith('.sql')).sort();
  return transaction(pool, async (client) => {
    // Serialises concurrent migration runs; released at commit.
    await client.query('SELECT pg_advisory_xact_lock(727274)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)');
    const { rows } = await client.query<{ name: string }>('SELECT name FROM schema_migrations');
    const done = new Set(rows.map((r) => r.name));
    const applied: string[] = [];
    for (const file of files) {
      if (done.has(file)) continue;
      await client.query(await readFile(new URL(file, directory), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      applied.push(file);
    }
    return applied;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const pool = createPool(required('DATABASE_URL'));
  try {
    log('info', 'migrations finished', { applied: await migrate(pool) });
  } finally {
    await pool.end();
  }
}
