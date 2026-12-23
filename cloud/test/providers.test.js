import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

describe('who may come in', () => {
  let t;
  after(async () => t?.close());

  test("an email account cannot claim the owner's address, whatever Supabase has switched on", async () => {
    t = await setup();
    for (const [id, providers] of [['00000000-0000-4000-8000-0000000000e1', ['email']], ['00000000-0000-4000-8000-0000000000e2', []], ['00000000-0000-4000-8000-0000000000e3', ['email', 'google']]]) {
      const token = t.fakeSupabase.addUser({ id, email: 'owner@impulse.test', providers });
      const res = await t.request('/v1/me', { headers: { authorization: `Bearer ${token}` } });
      assert.equal(res.status, 401, providers.join('+') || 'none');
    }
    const { rows } = await t.pool.query('select count(*)::int as n from "user" where email = $1', ['owner@impulse.test']);
    assert.equal(rows[0].n, 0);
  });
});
