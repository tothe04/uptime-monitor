import type { Pool } from '../../src/db.ts';
import { migrate } from '../../src/migrate.ts';

/**
 * Empties and migrates the test database. Asks the server for the database name,
 * so a mistyped connection string cannot wipe a real database.
 */
export async function resetTestDatabase(pool: Pool): Promise<void> {
  try {
    const { rows } = await pool.query<{ name: string }>('SELECT current_database() AS name');
    const name = rows[0]?.name ?? '';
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
