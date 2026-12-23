import test from 'node:test';
import assert from 'node:assert/strict';
import { sslFor } from '../src/db.js';

test('only a database on this machine is reached without TLS', () => {
  assert.equal(sslFor('postgres://u:p@localhost:5432/x'), false);
  assert.equal(sslFor('postgres://u:p@127.0.0.1:5432/x'), false);
  assert.ok(sslFor('postgresql://postgres.ref:p@aws-0-us-west-2.pooler.supabase.com:6543/postgres'));
  assert.ok(sslFor('postgresql://postgres:p@db.ref.supabase.co:5432/postgres'));
});
