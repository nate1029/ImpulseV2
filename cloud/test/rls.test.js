import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

describe('RLS', () => {
  let t;
  after(async () => t?.close());

  test('all public tables have RLS enabled', async () => {
    t = await setup();
    const { rows } = await t.pool.query(
      `select c.relname, c.relrowsecurity
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'`,
    );
    for (const row of rows) {
      assert.equal(row.relrowsecurity, true, `${row.relname} should have RLS enabled`);
    }
  });
});
