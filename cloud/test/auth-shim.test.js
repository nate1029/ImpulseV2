import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

describe('auth shim', () => {
  let t;
  after(async () => t?.close());

  test('invalid token returns 401', async () => {
    t = await setup();
    const res = await t.request('/v1/me', { headers: { authorization: 'Bearer garbage' } });
    assert.equal(res.status, 401);
  });

  test('banned user returns 403', async () => {
    const { token, user } = await t.signUp('ban-test@impulse.test');
    await t.pool.query(`update "user" set banned = true where id = $1`, [user.id]);
    const res = await t.request('/v1/me', { headers: t.bearer(token) });
    assert.equal(res.status, 403);
  });

  test('admin email gets admin role', async () => {
    const { token } = await t.signUp('owner@impulse.test', { name: 'Owner' });
    const res = await t.request('/v1/me', { headers: t.bearer(token) });
    const data = await res.json();
    assert.equal(data.isAdmin, true);
  });
});
