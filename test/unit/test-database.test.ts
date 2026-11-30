import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pool } from '../../src/db.ts';
import { resetTestDatabase } from '../support/test-database.ts';

test('refuses to wipe a database whose name does not end with _test', async () => {
  const queries: string[] = [];
  const pool = {
    query: async (sql: string) => {
      queries.push(sql);
      return { rows: [{ name: 'monitor' }] };
    },
    end: async () => {},
  } as unknown as Pool;

  await assert.rejects(resetTestDatabase(pool), /Refusing to wipe database "monitor"/);
  assert.equal(queries.length, 1, 'nothing beyond the name lookup was executed');
});
