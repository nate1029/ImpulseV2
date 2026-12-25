import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { createStarReader } from '../src/stars.js';
import { createLiveApi, firstName } from '../src/live.js';

/** GitHub's stargazer pages, oldest first, for `count` people. */
function fakeGitHub(state) {
  const calls = [];
  const fetchImpl = async (url, { headers }) => {
    calls.push({ url, headers });
    if (state.down) return new Response('{}', { status: 403 });
    const page = Number(new URL(url).searchParams.get('page'));
    const per = Number(new URL(url).searchParams.get('per_page'));
    const last = Math.max(1, Math.ceil(state.count / per));
    const people = [];
    for (let i = (page - 1) * per; i < Math.min(state.count, page * per); i++) people.push({ starred_at: new Date(1.7e12 + i * 1000).toISOString(), user: { login: `maker-${i + 1}` } });
    return Response.json(people, { headers: page < last ? { link: `<https://api.github.com/x?per_page=${per}&page=${page + 1}>; rel="next", <https://api.github.com/x?per_page=${per}&page=${last}>; rel="last"` } : {} });
  };
  return { fetchImpl, calls };
}

describe('stars from GitHub', () => {
  test('counts across pages, follows new pages and lost stars, and costs one request once it knows the page', async () => {
    const state = { count: 0 };
    const { fetchImpl, calls } = fakeGitHub(state);
    const read = createStarReader({ fetch: fetchImpl, token: 'test-token' });
    assert.deepEqual(await read(), { count: 0, recent: [] });
    for (const count of [1, 99, 100, 101, 102, 350, 299, 300, 200]) {
      state.count = count;
      const r = await read();
      assert.equal(r.count, count, `count ${count}`);
      assert.equal(r.recent[0].name, `maker-${count}`, `newest of ${count}`);
      assert.ok(r.recent.length <= 8);
    }
    calls.length = 0;
    await read();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].headers.authorization, 'Bearer test-token');
  });

  test('the newest names stay visible when a page has just begun', async () => {
    const state = { count: 100 };
    const read = createStarReader({ fetch: fakeGitHub(state).fetchImpl, token: 'test-token' });
    await read();
    state.count = 101;
    assert.deepEqual((await read()).recent.slice(0, 3).map((p) => p.name), ['maker-101', 'maker-100', 'maker-99']);
  });
});

describe('the live screen and feedback', () => {
  let t; let owner; let member;
  const write = (token) => ({ ...t.bearer(token), 'x-impulse-admin': '1' });
  // The answer is kept for a moment; a real screen asks again.
  const show = async () => { await new Promise((r) => setTimeout(r, 1550)); return (await t.request('/v1/live')).json(); };
  const age = (id) => t.pool.query(`update "user" set "createdAt" = now() - interval '1 hour' where id = $1`, [id]);

  before(async () => {
    t = await setup();
    owner = await t.signUp('owner@impulse.test', { name: 'Olive Owner' });
    member = await t.signUp('member@impulse.test', { name: 'Mira Member' });
    await age(owner.user.id);
  });
  after(async () => { await t.close(); });

  test('someone new is announced with their first name, and nothing else about them leaves the server', async () => {
    assert.equal((await show()).users.count, 1, 'the website is still about to send the name');
    const yes = await t.json('/v1/live-name', { show: true, first: true }, { headers: t.bearer(member.token) });
    assert.equal((await yes.json()).liveName, 'Mira');
    const live = await show();
    assert.equal(live.users.count, 2);
    assert.equal(live.users.recent[0].name, 'Mira');
    assert.equal(live.users.recent[1].name, null, 'signed up in the app: counted, not named');
    const text = JSON.stringify(live);
    for (const secret of ['Member', 'Olive', '@impulse.test', member.user.id, owner.user.id]) assert.ok(!text.includes(secret), `leaks ${secret}`);
    await t.json('/v1/live-name', { show: false }, { headers: t.bearer(member.token) });
    await age(member.user.id);
    assert.equal((await show()).users.recent.find((r) => r.name), undefined, 'and can be switched off');
    const again = await t.json('/v1/live-name', { show: true, first: true }, { headers: t.bearer(member.token) });
    assert.equal((await again.json()).liveName, null, 'signing in again does not switch it back on');
  });

  test('without a GitHub token the screen is told to ask GitHub itself', async () => {
    const live = await show();
    assert.deepEqual(live.stars, { count: 0, recent: [], ask: true });
  });

  test('with a token the stars come along, and an outage keeps the last number', async () => {
    const state = { count: 7 };
    const { fetchImpl } = fakeGitHub(state);
    const live = createLiveApi({ pool: t.pool, config: { githubToken: 'x' }, log: () => {}, fetch: fetchImpl });
    const first = await (await live.show()).json();
    assert.equal(first.stars.count, 7);
    assert.equal(first.stars.recent[0].name, '@maker-7');
    assert.equal(first.stars.ask, undefined);
    state.down = true;
    const down = createLiveApi({ pool: t.pool, config: { githubToken: 'x' }, log: () => {}, fetch: fetchImpl });
    assert.equal((await (await down.show()).json()).stars.ask, true, 'never answered yet: the screen asks');
  });

  test('the remote is for admins, with the admin header', async () => {
    for (const [path, init] of [['/admin/api/live', {}], ['/admin/api/feedback', {}], ['/admin/api/live/people', {}]]) {
      assert.equal((await t.request(path, init)).status, 401);
      assert.equal((await t.request(path, { headers: t.bearer(member.token) })).status, 403);
      assert.equal((await t.request(path, { headers: t.bearer(owner.token) })).status, 200);
    }
    for (const path of ['/admin/api/live', '/admin/api/live/paper', '/admin/api/live/paper/remove', '/admin/api/live/people/done']) {
      assert.equal((await t.json(path, { name: 'x' }, { headers: write(member.token) })).status, 403);
      assert.equal((await t.json(path, { name: 'x' }, { headers: t.bearer(owner.token) })).status, 403, 'no header');
    }
    assert.equal((await t.pool.query('select count(*)::int as n from paper_entry')).rows[0].n, 0);
  });

  test('people who registered on paper count on the screen, are no accounts, and only their first name shows', async () => {
    const add = (body) => t.json('/admin/api/live/paper', body, { headers: write(owner.token) });
    await add({ name: 'Zed  Longname', contact: '98000 00000', message: 'I liked the simulator', kind: 'star' });
    assert.equal((await (await add({})).json()).added, '');
    const live = await show();
    assert.deepEqual([live.stars.count, live.stars.recent.length, live.users.count], [0, 0, 4], 'nothing by hand ever adds a star');
    assert.deepEqual(live.users.recent.slice(0, 2).map((r) => r.name), [null, 'Zed'], 'no name is not given one');
    for (const secret of ['Longname', '98000', 'simulator']) assert.ok(!JSON.stringify(live).includes(secret), `leaks ${secret}`);
    const overview = await (await t.request('/admin/api/overview', { headers: t.bearer(owner.token) })).json();
    assert.equal(overview.totals.users, 2, 'accounts are only accounts');
  });

  test('the list has everyone with their data, and people can be ticked off', async () => {
    const list = async (q = '') => (await t.request(`/admin/api/live/people${q}`, { headers: t.bearer(owner.token) })).json();
    const post = (path, body) => t.json(`/admin/api/live/${path}`, body, { headers: write(owner.token) });
    const all = await list();
    assert.equal(all.total, 4);
    assert.deepEqual(all.people.map((p) => p.source), ['paper', 'paper', 'account', 'account']);
    const { name, contact, message, done } = all.people[1];
    assert.deepEqual({ name, contact, message, done }, { name: 'Zed Longname', contact: '98000 00000', message: 'I liked the simulator', done: false });
    assert.deepEqual((await list('?q=MEMBER@')).people.map((p) => p.contact), ['member@impulse.test']);
    assert.equal((await list('?q=%25')).total, 0, 'a % is only a %');
    assert.equal((await list('?from=paper')).total, 2);
    assert.equal((await post('people/done', { id: member.user.id, done: true })).status, 200);
    assert.equal((await post('people/done', { id: all.people[1].id, done: true })).status, 200);
    assert.equal((await list('?left=1')).total, 2);
    await post('people/done', { id: member.user.id, done: false });
    assert.equal((await list('?left=1')).total, 3);
    assert.equal((await post('people/done', { id: 'paper-999', done: true })).status, 404);
    for (const id of [member.user.id, 'paper-1 or 1=1', undefined]) assert.equal((await post('paper/remove', { id })).status, 404, 'only paper entries');
    assert.equal((await (await post('paper/remove', { id: all.people[0].id })).json()).paper, 1);
    assert.equal((await list()).total, 3);
    assert.equal((await t.pool.query('select count(*)::int as n from "user"')).rows[0].n, 2);
    await post('paper/remove', { id: all.people[1].id });
  });

  test('settings are checked, kept, and reach the screen', async () => {
    const set = (body) => t.json('/admin/api/live', body, { headers: write(owner.token) });
    for (const bad of [{ themes: [] }, { themes: ['flip', 'flip'] }, { themes: ['x'] }, { themeSeconds: 3 }, { idleSeconds: -1 }, { nameSeconds: 0 }, { nameSeconds: '8' }, { nope: 1 }, { now: 'x' }]) {
      assert.equal((await set(bad)).status, 400, JSON.stringify(bad));
    }
    assert.equal((await set({ themes: ['loop', 'flip'], themeSeconds: 0, idleSeconds: 45, nameSeconds: 12 })).status, 200);
    assert.equal((await set({ now: 'bench' })).status, 200);
    const live = await show();
    assert.deepEqual(live.settings, { themes: ['loop', 'flip'], themeSeconds: 0, idleSeconds: 45, nameSeconds: 12 });
    assert.equal(live.now.show, 'bench');
    assert.ok(live.now.id);
  });

  test('feedback is kept with who said it', async () => {
    const say = (body) => t.json('/v1/feedback', body, { headers: t.bearer(member.token) });
    assert.equal((await t.json('/v1/feedback', { message: 'x' })).status, 401);
    assert.equal((await say({ message: '   ' })).status, 400);
    assert.equal((await say({ message: 'I want to water my plants.', topics: ['Student', 5, 'Build a project'], origin: 'edited' })).status, 200);
    assert.equal((await say({ message: 'x'.repeat(5000), origin: 'made-up' })).status, 200);
    const me = await (await t.request('/v1/me', { headers: t.bearer(member.token) })).json();
    assert.equal(me.gaveFeedback, true);
    const list = await (await t.request('/admin/api/feedback', { headers: t.bearer(owner.token) })).json();
    assert.equal(list.total, 2);
    assert.equal(list.feedback[0].message.length, 1000);
    assert.equal(list.feedback[0].origin, 'own');
    const { message, topics, origin, source, user } = list.feedback[1];
    assert.deepEqual({ message, topics, origin, source, name: user.name, email: user.email }, { message: 'I want to water my plants.', topics: ['Student', 'Build a project'], origin: 'edited', source: 'sign-up', name: 'Mira Member', email: 'member@impulse.test' });
    for (let i = 0; i < 18; i++) assert.equal((await say({ message: `again ${i}` })).status, 200);
    assert.equal((await say({ message: 'one too many' })).status, 429);
  });
});

test('a first name is a first name', () => {
  for (const [from, to] of [['Asha Patel', 'Asha'], ['  <img src=x>  ', 'img'], ['मीरा शर्मा', 'मीरा'], ["D'Arcy Lane", "D'Arcy"], ['', ''], [null, ''], ['A'.repeat(50), 'A'.repeat(20)], ['🙂', '']]) assert.equal(firstName(from), to);
});
