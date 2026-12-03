import { setTimeout as sleep } from 'node:timers/promises';
import type { Pool } from '../../src/db.ts';
import { migrate } from '../../src/migrate.ts';

/** Asks the server for the database name; waits for a database container that is still starting. */
async function currentDatabase(pool: Pool): Promise<string> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      const { rows } = await pool.query<{ name: string }>('SELECT current_database() AS name');
      return rows[0]?.name ?? '';
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await sleep(1000);
    }
  }
}

/**
 * Empties and migrates the test database. Asks the server for the database name,
 * so a mistyped connection string cannot wipe a real database.
 */
export async function resetTestDatabase(pool: Pool): Promise<void> {
  try {
    const name = await currentDatabase(pool);
    if (!name.endsWith('_test')) {
      throw new Error(`Refusing to wipe database "${name}": its name must end with _test`);
    }
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await migrate(pool);
  } catch (err) {
    await pool.end();
    throw err;
  }
}
