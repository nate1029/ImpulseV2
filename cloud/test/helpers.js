import http from 'node:http';
import { createPool } from '../src/db.js';
import { createApp } from '../src/app.js';
import { migrate } from '../src/migrate.js';

export const BASE = 'http://localhost:8787';
const DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://impulse@127.0.0.1:55432/impulse_test';

export async function startFakeAnthropic() {
  const calls = [];
  const fake = {
    calls,
    usage: { input_tokens: 1200, cache_read_input_tokens: 8000, cache_creation_input_tokens: 500, output_tokens: 300 },
    reply: null, url: '', close: () => {},
  };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || '{}');
    calls.push({ url: req.url, headers: req.headers, body });
    if (req.headers['x-api-key'] !== 'test-anthropic-key') {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }));
      return;
    }
    const custom = fake.reply?.(body);
    if (custom?.status) { res.writeHead(custom.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(custom.json)); return; }
    const usage = custom?.usage || fake.usage;
    const message = { id: 'msg_test', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } };
    if (!body.stream) {
      res.writeHead(200, { 'content-type': 'application/json', 'request-id': 'req_test' });
      res.end(JSON.stringify({ ...message, content: [{ type: 'text', text: 'Hello from the fake API.' }], stop_reason: 'end_turn', usage }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'request-id': 'req_test' });
    const events = custom?.events || [
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello ' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'from the fake API.' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: usage.output_tokens } },
      { type: 'message_stop' },
    ];
    for (const event of events) {
      if (event === 'hang') return;
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      await new Promise((r) => setTimeout(r, 2));
    }
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fake.url = `http://127.0.0.1:${server.address().port}`;
  fake.close = () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); });
  return fake;
}

export async function startFakeOpenAI() {
  const calls = [];
  const fake = {
    calls,
    usage: { input_tokens: 10000, input_tokens_details: { cached_tokens: 8000 }, output_tokens: 300, output_tokens_details: { reasoning_tokens: 100 }, total_tokens: 10300 },
    reply: null, url: '', close: () => {},
  };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || '{}');
    calls.push({ url: req.url, headers: req.headers, body });
    if (req.headers.authorization !== 'Bearer test-openai-key') {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Incorrect API key provided', type: 'invalid_request_error', code: 'invalid_api_key' } }));
      return;
    }
    const custom = fake.reply?.(body);
    if (custom?.status) { res.writeHead(custom.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(custom.json)); return; }
    const usage = custom?.usage || fake.usage;
    const served = `${body.model}-2026-03-05`;
    const message = { type: 'message', id: 'msg_test', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Hello from the fake API.', annotations: [] }] };
    const response = { id: 'resp_test', object: 'response', model: served, status: 'completed', output: [message], usage };
    if (!body.stream) {
      res.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'req_openai_test' });
      res.end(JSON.stringify(response));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'req_openai_test' });
    const events = custom?.events || [
      { type: 'response.created', response: { ...response, status: 'in_progress', output: [], usage: null } },
      { type: 'response.output_item.added', output_index: 0, item: { ...message, status: 'in_progress', content: [] } },
      { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'Hello ' },
      { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'from the fake API.' },
      { type: 'response.output_item.done', output_index: 0, item: message },
      { type: 'response.completed', response },
    ];
    for (const event of events) {
      if (event === 'hang') return;
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      await new Promise((r) => setTimeout(r, 2));
    }
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fake.url = `http://127.0.0.1:${server.address().port}`;
  fake.close = () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); });
  return fake;
}

export async function startFakeSupabase() {
  const users = new Map();
  const server = http.createServer(async (req, res) => {
    if (req.url === '/auth/v1/user' && req.method === 'GET') {
      const token = (req.headers.authorization || '').replace('Bearer ', '');
      const user = users.get(token);
      if (!user) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"invalid_token"}'); return; }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(user)); return;
    }
    const adminMatch = req.url?.match(/^\/auth\/v1\/admin\/users\/([^/]+)$/);
    if (adminMatch) {
      if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ identities: [{ provider: 'google' }] })); return; }
      if (req.method === 'PUT') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); return; }
    }
    if (req.url === '/auth/v1/logout' && req.method === 'POST') { res.writeHead(204); res.end(); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, users,
    addUser({ id, email, name = 'Test User', emailVerified = true, providers = ['google'] }) {
      const token = `test-token-${id}`;
      users.set(token, {
        id, email,
        email_confirmed_at: emailVerified ? new Date().toISOString() : null,
        user_metadata: { name },
        app_metadata: { provider: providers[0], providers },
        created_at: new Date().toISOString(),
      });
      return token;
    },
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  };
}

export function testConfig(overrides = {}) {
  return {
    baseURL: BASE, production: false, databaseURL: DATABASE_URL,
    supabase: { url: 'http://127.0.0.1:9', anonKey: 'test-anon-key', serviceRoleKey: 'test-service-key' },
    anthropic: { apiKey: 'test-anthropic-key', baseURL: 'http://127.0.0.1:9' },
    openai: { apiKey: 'test-openai-key', baseURL: 'http://127.0.0.1:9' },
    adminEmails: ['owner@impulse.test'],
    trustedOrigins: [], websiteURL: 'https://impulse-ide.vercel.app',
    ...overrides,
  };
}

export async function setup({ fake, fakeOpenAI } = {}) {
  const fakeSupabase = await startFakeSupabase();
  const pool = createPool(DATABASE_URL, { max: 4 });
  await pool.query('drop schema if exists public cascade');
  await pool.query('create schema public');
  const config = testConfig({
    supabase: { url: fakeSupabase.url, anonKey: 'test-anon-key', serviceRoleKey: 'test-service-key' },
    ...(fake ? { anthropic: { apiKey: 'test-anthropic-key', baseURL: fake.url } } : {}),
    ...(fakeOpenAI ? { openai: { apiKey: 'test-openai-key', baseURL: fakeOpenAI.url } } : {}),
  });
  await migrate({ pool });
  const logs = [];
  const background = [];
  const { app, settings } = createApp({
    config, pool, log: (m) => logs.push(m), background: (p) => background.push(p.catch(() => {})),
  });
  const randomIP = () => `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 254 + 1) | 0}`;
  const request = (path, init = {}) => {
    const headers = new Headers(init.headers || {});
    if (!headers.has('x-forwarded-for')) headers.set('x-forwarded-for', randomIP());
    return app.fetch(new Request(`${BASE}${path}`, { ...init, headers }));
  };
  const t = {
    pool, config, app, settings, logs, request, fakeSupabase,
    settleBackground: () => Promise.all(background.splice(0)),
    async close() {
      await t.settleBackground();
      await pool.end();
      await fakeSupabase.close();
    },
    json: (path, body, init = {}) => request(path, {
      method: 'POST', ...init,
      headers: { 'content-type': 'application/json', ...(init.headers || {}) },
      body: JSON.stringify(body),
    }),
    async signUp(email, { name = 'Test User' } = {}) {
      const id = crypto.randomUUID();
      const token = fakeSupabase.addUser({ id, email, name });
      await request('/v1/me', { headers: { authorization: `Bearer ${token}` } });
      return { token, user: { id, email, name } };
    },
    bearer: (token) => ({ authorization: `Bearer ${token}` }),
  };
  return t;
}

export async function readAll(res) {
  return new TextDecoder().decode(await res.arrayBuffer());
}
