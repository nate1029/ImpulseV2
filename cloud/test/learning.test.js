import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { validateFix, validateOutcome, validateRecipe, refreshPlaybooks, refreshManifest } from '../src/learning.js';

const FIX = {
  hash: '9f2b7c1d3e4a5b60', signature: "compile:CODE_ERROR:<file>:<line>: error: 'ledcSetup' was not declared in this scope", kind: 'compile', failureCode: 'CODE_ERROR',
  board: 'esp32:esp32:esp32doit-devkit-v1', core: 'esp32:esp32', coreVersion: '3.3.12', libraries: ['WiFi'],
  errorExcerpt: "<file>:6:3: error: 'ledcSetup' was not declared in this scope",
  diff: '@@ -6 +6 @@\n-  ledcSetup(0, 5000, 8);\n-  ledcAttachPin(2, 0);\n+  ledcAttach(2, 5000, 8);', fixedBy: 'agent', model: 'claude-sonnet-5-5',
};

describe('learning from fixes', () => {
  let t;
  let a;
  let b;
  let owner;
  before(async () => {
    t = await setup();
    a = await t.signUp('learner-a@impulse.test');
    b = await t.signUp('learner-b@impulse.test');
    owner = await t.signUp('owner@impulse.test');
  });
  after(async () => { await t.close(); });

  test('validation bounds every field', () => {
    assert.equal(validateFix(null).error, 'Send a fix record.');
    assert.match(validateFix({ ...FIX, hash: 'nope' }).error, /signature and its hash/);
    assert.match(validateFix({ ...FIX, kind: 'link' }).error, /compile or upload/);
    assert.match(validateFix({ ...FIX, diff: 'x'.repeat(7000) }).error, /too long/);
    assert.match(validateFix({ ...FIX, diff: '' }).error, /compile fix needs a diff/);
    assert.equal(validateFix({ ...FIX, kind: 'upload', diff: '' }).error, undefined);
    const ok = validateFix({ ...FIX, fixedBy: 'robot', libraries: ['a', 1, 'b'] });
    assert.equal(ok.value.fixedBy, 'unknown');
    assert.deepEqual(ok.value.libraries, ['a', 'b']);
  });

  test('a signed-in user shares a fix; it is stored with the app version', async () => {
    const res = await t.json('/v1/learn/fixes', FIX, { headers: { ...t.bearer(a.token), 'x-impulse-client': 'Impulse IDE/2.0.0-beta.2' } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.stored, true);
    const { rows } = await t.pool.query('select * from fix_record where id = $1', [body.id]);
    assert.equal(rows[0].signature_hash, FIX.hash);
    assert.equal(rows[0].app_version, 'Impulse IDE/2.0.0-beta.2');
    assert.deepEqual(rows[0].libraries, ['WiFi']);
  });

  test('anonymous and invalid records are refused', async () => {
    assert.equal((await t.json('/v1/learn/fixes', FIX)).status, 401);
    const bad = await t.json('/v1/learn/fixes', { ...FIX, errorExcerpt: '' }, { headers: t.bearer(a.token) });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error, 'invalid_fix');
  });

  test('known fixes come back with counts, the same board first', async () => {
    await t.json('/v1/learn/fixes', { ...FIX, board: 'esp32:esp32:esp32', diff: FIX.diff.replace('5000', '4000') }, { headers: t.bearer(b.token) });
    const res = await t.request(`/v1/learn/fixes?hash=${FIX.hash}&board=esp32:esp32:esp32`, { headers: t.bearer(b.token) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.fixes, 2);
    assert.equal(body.users, 2);
    assert.equal(body.known.length, 2);
    assert.equal(body.known[0].board, 'esp32:esp32:esp32');
    assert.match(body.known[0].diff, /4000/);
    const none = await (await t.request('/v1/learn/fixes?hash=0000000000000000', { headers: t.bearer(a.token) })).json();
    assert.deepEqual(none, { hash: '0000000000000000', fixes: 0, users: 0, known: [] });
  });

  test('the manifest lists the most common errors with their latest fix', async () => {
    const res = await t.request('/v1/knowledge/manifest', { headers: t.bearer(a.token) });
    assert.equal(res.status, 200);
    const m = await res.json();
    assert.equal(m.version, 1);
    assert.equal(m.signatures[0].hash, FIX.hash);
    assert.equal(m.signatures[0].fixes, 2);
    assert.equal(m.signatures[0].users, 2);
    assert.equal(m.signatures[0].byAgent, 2);
    assert.match(m.signatures[0].diff, /ledcAttach/);
  });

  test('the admin sees what people struggle with', async () => {
    const res = await t.request('/admin/api/learning?days=30', { headers: t.bearer(owner.token) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.signatures[0].hash, FIX.hash);
    assert.equal(body.total, 2);
    assert.equal((await t.request('/admin/api/learning', { headers: t.bearer(a.token) })).status, 403);
  });

  test('turning learning off stops intake without failing the app', async () => {
    await t.pool.query(`insert into app_setting (key, value) values ('learningEnabled', 'false') on conflict (key) do update set value = 'false'`);
    t.settings.invalidate();
    const res = await t.json('/v1/learn/fixes', FIX, { headers: t.bearer(a.token) });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, stored: false, reason: 'learning_off' });
    await t.pool.query(`delete from app_setting where key = 'learningEnabled'`);
    t.settings.invalidate();
  });

  test('a user cannot flood the store', async () => {
    const c = await t.signUp('learner-c@impulse.test');
    for (let i = 0; i < 60; i++) {
      const r = await t.json('/v1/learn/fixes', { ...FIX, hash: `a${String(i).padStart(15, '0')}` }, { headers: t.bearer(c.token) });
      assert.equal(r.status, 200);
    }
    const over = await t.json('/v1/learn/fixes', FIX, { headers: t.bearer(c.token) });
    assert.equal(over.status, 429);
  });

  test('outcomes validate and store; ranking prefers a proven fix', async () => {
    assert.match(validateOutcome(null).error, /Send an outcome/);
    assert.match(validateOutcome({ hash: '9f2b7c1d3e4a5b60', worked: 'yes', diff: 'x' }).error, /worked must be/);
    assert.match(validateOutcome({ hash: '9f2b7c1d3e4a5b60', worked: true }).error, /diff or diffHash/);

    const d = await t.signUp('learner-d@impulse.test');
    const hash = 'c1c1c1c1c1c1c1c1';
    const base = { ...FIX, hash, errorExcerpt: '<file>:9:3: error: rank-me' };
    // Fix A: one person. Fix B: one person but a proven success.
    await t.json('/v1/learn/fixes', { ...base, diff: '@@ -9 +9 @@\n-A_OLD\n+A_NEW' }, { headers: t.bearer(d.token) });
    await t.json('/v1/learn/fixes', { ...base, diff: '@@ -9 +9 @@\n-B_OLD\n+B_NEW' }, { headers: t.bearer(d.token) });
    const good = await t.json('/v1/learn/outcome', { hash, diff: '@@ -9 +9 @@\n-B_OLD\n+B_NEW', worked: true }, { headers: t.bearer(d.token) });
    assert.equal(good.status, 200);
    assert.equal((await good.json()).stored, true);

    await refreshPlaybooks(t.pool);
    const res = await t.request(`/v1/learn/fixes?hash=${hash}&board=${encodeURIComponent(base.board)}`, { headers: t.bearer(d.token) });
    const body = await res.json();
    assert.equal(body.fixes, 2);
    // The playbook now serves it, and the proven fix (B) ranks first.
    assert.match(body.known[0].diff, /B_NEW/);
    assert.equal(body.known[0].worked, 1);
  });

  test('outcomes are refused when not signed in', async () => {
    assert.equal((await t.json('/v1/learn/outcome', { hash: '9f2b7c1d3e4a5b60', worked: true, diffHash: 'deadbeef' })).status, 401);
  });

  test('recipe validation bounds fields', () => {
    assert.match(validateRecipe({}).error, /task it solves/);
    assert.match(validateRecipe({ task: 'blink' }).error, /needs its sketch/);
    const ok = validateRecipe({ task: 'Blink an LED', sketch: 'void setup(){}', board: 'uno', proof: 'bogus', libraries: ['Servo', 2] });
    assert.equal(ok.value.proof, 'compiled');
    assert.deepEqual(ok.value.libraries, ['Servo']);
  });

  test('recipes are off by default, on when enabled, and retrievable by task', async () => {
    const e = await t.signUp('learner-e@impulse.test');
    const recipe = { task: 'Read a DHT22 and print the temperature', sketch: '#include <DHT.h>\nvoid setup(){}\nvoid loop(){}', board: 'esp32:esp32:esp32s3', core: 'esp32:esp32', coreVersion: '3.3.12', libraries: ['DHT sensor library'], proof: 'compiled' };

    // Off by default.
    const off = await t.json('/v1/learn/recipes', recipe, { headers: t.bearer(e.token) });
    assert.deepEqual(await off.json(), { ok: true, stored: false, reason: 'recipes_off' });

    // Owner turns recipe sharing on.
    await t.pool.query(`insert into app_setting (key, value) values ('recipeSharingEnabled', 'true') on conflict (key) do update set value = 'true'`);
    t.settings.invalidate();

    const on = await t.json('/v1/learn/recipes', recipe, { headers: t.bearer(e.token) });
    assert.equal(on.status, 200);
    assert.equal((await on.json()).stored, true);

    // Exact task+board lookup (no embedder needed) returns the sketch, once an admin approved it.
    const look = async () => (await t.request(`/v1/learn/recipes?task=${encodeURIComponent(recipe.task)}&board=${encodeURIComponent(recipe.board)}`, { headers: t.bearer(e.token) })).json();
    assert.equal((await look()).recipes.length, 0);
    const waiting = (await (await t.request('/admin/api/learning', { headers: t.bearer(owner.token) })).json()).recipes;
    assert.equal(waiting.length, 1);
    const decide = (who, headers = { 'x-impulse-admin': '1' }) => t.json(`/admin/api/recipes/${waiting[0].id}`, { action: 'approve' }, { headers: { ...t.bearer(who.token), ...headers } });
    assert.equal((await decide(e)).status, 403);
    assert.equal((await decide(owner, {})).status, 403);
    assert.equal((await decide(owner)).status, 200);
    const got = await look();
    assert.equal(got.recipes.length, 1);
    assert.match(got.recipes[0].sketch, /DHT\.h/);
    assert.equal(got.recipes[0].proof, 'compiled');

    await t.pool.query(`delete from app_setting where key = 'recipeSharingEnabled'`);
    t.settings.invalidate();
  });

  test('an unsolved problem is stored without code, and shows where Impulse is weak', async () => {
    const f = await t.signUp('learner-f@impulse.test');
    const u = { hash: 'd1d1d1d1d1d1d1d1', signature: "compile:CODE_ERROR:<file>:<line>: error: 'foo' was not declared", kind: 'compile', ended: 'gave_up', attempts: 3, board: FIX.board, libraries: ['WiFi'], sketch: 'void setup(){}', prompt: 'my secret' };
    assert.equal((await t.json('/v1/learn/unsolved', u)).status, 401);
    assert.equal((await t.json('/v1/learn/unsolved', { ...u, ended: 'bored' }, { headers: t.bearer(f.token) })).status, 400);
    for (const who of [f, a]) assert.equal((await (await t.json('/v1/learn/unsolved', u, { headers: t.bearer(who.token) })).json()).stored, true);
    const { rows } = await t.pool.query('select * from unsolved_record');
    assert.doesNotMatch(JSON.stringify(rows), /secret|void setup/);
    const { unsolved } = await (await t.request('/admin/api/learning', { headers: t.bearer(owner.token) })).json();
    assert.deepEqual([unsolved[0].users, unsolved[0].agentFailed, unsolved[0].solved, unsolved[0].libraries], [2, 2, 0, ['WiFi']]);
  });

  test('a fix whose error is not about the sketch is counted but never offered', async () => {
    const g = await t.signUp('learner-g@impulse.test');
    const bad = { ...FIX, hash: 'e1e1e1e1e1e1e1e1', signature: 'compile:COMPILE_FAILED:error during build: exit status <n>' };
    await t.json('/v1/learn/fixes', bad, { headers: t.bearer(g.token) });
    await refreshPlaybooks(t.pool);
    const known = await (await t.json('/v1/learn/known', { hash: bad.hash }, { headers: t.bearer(g.token) })).json();
    assert.deepEqual([known.fixes, known.known], [1, []]);
  });

  test('a known fix that keeps failing is dropped, by the hash the app was given', async () => {
    const g = await t.signUp('learner-h@impulse.test');
    const long = { ...FIX, hash: 'f1f1f1f1f1f1f1f1', diff: `@@ -1 +1 @@\n-old\n+new\n${'+ // more\n'.repeat(300)}` };
    await t.json('/v1/learn/fixes', long, { headers: t.bearer(g.token) });
    const ask = async () => (await (await t.json('/v1/learn/known', { hash: long.hash }, { headers: t.bearer(g.token) })).json()).known;
    const [offered] = await ask();
    assert.match(offered.diffHash, /^[a-f0-9]{32}$/);
    await t.json('/v1/learn/outcome', { hash: long.hash, diffHash: offered.diffHash, worked: false }, { headers: t.bearer(g.token) });
    assert.deepEqual(await ask(), []);
    await refreshPlaybooks(t.pool);
    assert.deepEqual(await ask(), []);
  });

  test('refreshManifest writes a served row that the manifest endpoint uses', async () => {
    const data = await refreshManifest(t.pool);
    assert.equal(data.version, 1);
    const { rows } = await t.pool.query('select data from knowledge_manifest where id = 1');
    assert.equal(rows.length, 1);
    assert.ok(Array.isArray(rows[0].data.signatures));
  });
});
