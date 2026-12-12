import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pickModel, PROVIDERS, buildCompletion, parseCompletion, httpError, send, complete, completeJson, extractJson, listModels, testKey, AiError } from '../web/src/ai/providers.js';

const KEY = 'sk-test-SECRET-123';
const msgs = [{ role: 'system', content: 'Be strict.' }, { role: 'user', content: 'Hello' }];
const reply = (status, body, headers = {}) => ({ ok: status < 400, status, headers: new Headers(headers), text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

test('every provider host is allowed by the CSP connect-src, and nothing else is', () => {
  const csp = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url))).headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy').value;
  const connect = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('connect-src')).split(/\s+/).slice(1);
  for (const p of Object.values(PROVIDERS)) assert.ok(connect.includes(p.host), p.host + ' missing in connect-src');
  const extra = connect.filter((h) => h.startsWith('https://') && !h.includes('supabase.co') && !Object.values(PROVIDERS).some((p) => p.host === h));
  assert.deepEqual(extra, []);
});

test('the key goes only in a header, never in the URL or the body, and only to the provider host', () => {
  for (const [id, p] of Object.entries(PROVIDERS)) {
    const r = buildCompletion({ provider: id, key: KEY, model: 'm1' }, msgs);
    assert.ok(r.url.startsWith(p.host + '/'), r.url);
    assert.ok(!r.url.includes(KEY));
    assert.ok(!r.init.body.includes(KEY));
    assert.ok(Object.values(r.init.headers).some((v) => String(v).includes(KEY)));
  }
});

test('request shapes', () => {
  const g = buildCompletion({ provider: 'gemini', key: KEY, model: 'gemini-x' }, msgs);
  const gb = JSON.parse(g.init.body);
  assert.equal(g.init.headers['x-goog-api-key'], KEY);
  assert.equal(gb.systemInstruction.parts[0].text, 'Be strict.');
  assert.equal(gb.contents[0].role, 'user');
  assert.equal(gb.generationConfig.responseMimeType, 'application/json');
  const o = buildCompletion({ provider: 'openrouter', key: KEY, model: 'a/b:free' }, msgs);
  const ob = JSON.parse(o.init.body);
  assert.equal(o.init.headers.authorization, 'Bearer ' + KEY);
  assert.equal(ob.messages[0].role, 'system'); assert.equal(ob.model, 'a/b:free'); assert.equal(ob.temperature, 0);
  const a = buildCompletion({ provider: 'anthropic', key: KEY }, msgs);
  const ab = JSON.parse(a.init.body);
  assert.equal(a.init.headers['x-api-key'], KEY);
  assert.equal(a.init.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(ab.system, 'Be strict.'); assert.equal(ab.model, PROVIDERS.anthropic.defaultModel); assert.equal(ab.messages.length, 1);
});

test('missing provider, key or model gives a readable error', () => {
  assert.throws(() => buildCompletion({ provider: '', key: KEY }, msgs), (e) => e.kind === 'bad_request');
  assert.throws(() => buildCompletion({ provider: 'gemini', key: '' }, msgs), (e) => e.kind === 'auth');
  assert.throws(() => buildCompletion({ provider: 'openrouter', key: KEY }, msgs), (e) => e.kind === 'bad_request' && /model/.test(e.message));
});

test('parse: text, truncation, empty', () => {
  assert.equal(parseCompletion('gemini', { candidates: [{ content: { parts: [{ text: 'a' }, { text: 'b' }] } }] }), 'ab');
  assert.throws(() => parseCompletion('gemini', { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"a"' }] } }] }), (e) => e.kind === 'truncated' && e.partial === '{"a"');
  assert.throws(() => parseCompletion('gemini', { promptFeedback: { blockReason: 'SAFETY' } }), (e) => e.kind === 'bad_output' && /SAFETY/.test(e.message));
  assert.equal(parseCompletion('openrouter', { choices: [{ message: { content: 'x' }, finish_reason: 'stop' }] }), 'x');
  assert.throws(() => parseCompletion('openrouter', { choices: [{ message: { content: 'x' }, finish_reason: 'length' }] }), (e) => e.kind === 'truncated');
  assert.equal(parseCompletion('anthropic', { content: [{ type: 'text', text: 'y' }], stop_reason: 'end_turn' }), 'y');
  assert.throws(() => parseCompletion('anthropic', { content: [{ type: 'text', text: 'y' }], stop_reason: 'max_tokens' }), (e) => e.kind === 'truncated');
  assert.throws(() => parseCompletion('anthropic', { content: [] }), (e) => e.kind === 'bad_output');
});

test('HTTP errors are classified and never echo the key', () => {
  assert.equal(httpError(401, new Headers(), '{"error":{"message":"bad key"}}').kind, 'auth');
  assert.equal(httpError(403, new Headers(), '').kind, 'auth');
  const r = httpError(429, new Headers({ 'retry-after': '7' }), '');
  assert.equal(r.kind, 'rate'); assert.equal(r.retryAfterMs, 7000);
  assert.equal(httpError(429, new Headers(), '').retryAfterMs, null);
  assert.equal(httpError(429, new Headers(), '{"error":{"details":[{"retryDelay":"34s"}]}}').retryAfterMs, 34000, 'Gemini puts the wait in the body');
  assert.equal(httpError(404, new Headers(), '{"error":{"message":"no model"}}').kind, 'bad_request');
  assert.equal(httpError(503, new Headers(), '').kind, 'server');
});

test('send: network failure, cancel, non-JSON, and no credentials or referrer are sent', async () => {
  const req = { url: 'https://x.test/a', init: { method: 'GET' } };
  await assert.rejects(send(req, { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }), (e) => e.kind === 'network');
  await assert.rejects(send(req, { fetchImpl: async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; } }), (e) => e.kind === 'cancelled');
  await assert.rejects(send(req, { fetchImpl: async () => reply(200, '<html>') }), (e) => e.kind === 'bad_output');
  let seen;
  await send(req, { fetchImpl: async (u, i) => { seen = i; return reply(200, {}); } });
  assert.equal(seen.credentials, 'omit'); assert.equal(seen.referrerPolicy, 'no-referrer');
});

test('extractJson: plain, fenced, surrounded by prose, invalid', () => {
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('Sure! Here it is: [1,2,3] Hope that helps'), [1, 2, 3]);
  assert.throws(() => extractJson('no json here'), (e) => e.kind === 'bad_output');
});

test('completeJson repairs once, then gives up', async () => {
  const cfg = { provider: 'anthropic', key: KEY };
  const ans = (t) => reply(200, { content: [{ type: 'text', text: t }], stop_reason: 'end_turn' });
  let n = 0;
  assert.deepEqual(await completeJson(cfg, msgs, { fetchImpl: async () => ans(n++ ? '{"ok":true}' : 'oops {') }), { ok: true });
  assert.equal(n, 2);
  n = 0;
  await assert.rejects(completeJson(cfg, msgs, { fetchImpl: async () => { n++; return ans('still not json'); } }), (e) => e.kind === 'bad_output');
  assert.equal(n, 2);
  // a rate limit is not retried here: the job runner decides
  n = 0;
  await assert.rejects(complete(cfg, msgs, { fetchImpl: async () => { n++; return reply(429, '', { 'retry-after': '1' }); } }), (e) => e.kind === 'rate');
  assert.equal(n, 1);
});

test('listModels and testKey per provider', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(url);
    if (url.includes('/v1beta/models?')) return reply(200, { models: [{ name: 'models/gem-1', supportedGenerationMethods: ['generateContent'] }, { name: 'models/emb', supportedGenerationMethods: ['embedContent'] }] });
    if (url.includes(':generateContent')) return reply(200, { candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] });
    if (url.endsWith('/api/v1/key')) return reply(200, { data: {} });
    if (url.endsWith('/api/v1/models')) return reply(200, { data: [{ id: 'a/b:free' }, { id: 'c/d' }] });
    if (url.includes('/api/v1/chat/completions')) return reply(200, { choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }] });
    if (url.includes('/v1/models?')) return reply(200, { data: [{ id: 'claude-x' }] });
    if (url.endsWith('/v1/messages')) return reply(200, { content: [{ type: 'text', text: '{"ok":true}' }], stop_reason: 'end_turn' });
    return reply(404, '');
  };
  assert.deepEqual(await listModels({ provider: 'gemini', key: KEY }, { fetchImpl }), ['gem-1']);
  assert.deepEqual(await listModels({ provider: 'openrouter', key: KEY }, { fetchImpl }), ['a/b:free']);
  assert.deepEqual(await listModels({ provider: 'anthropic', key: KEY }, { fetchImpl }), ['claude-x']);
  assert.equal((await testKey({ provider: 'gemini', key: KEY }, { fetchImpl })).model, 'gem-1'); // default is not in this key's list, so one from the list is used
  assert.equal((await testKey({ provider: 'openrouter', key: KEY }, { fetchImpl })).model, 'a/b:free');
  assert.equal((await testKey({ provider: 'anthropic', key: KEY }, { fetchImpl })).model, 'claude-x');
  await assert.rejects(testKey({ provider: 'gemini', key: KEY }, { fetchImpl: async () => reply(401, '{"error":{"message":"API key not valid"}}') }), (e) => e instanceof AiError && e.kind === 'auth' && !e.message.includes(KEY));
});

test('a retired model is replaced by a current one from the key\'s own list', async () => {
  const fetchImpl = async (url, init) => {
    if (url.includes('/v1beta/models?')) return reply(200, { models: ['gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.5-flash-preview-x', 'gemini-3.5-pro'].map((n) => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) });
    const model = decodeURIComponent(url.match(/models\/([^:]+):/)[1]);
    if (model === 'gemini-2.5-flash') return reply(404, { error: { message: 'no longer available' } });
    return reply(200, { candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] });
  };
  assert.equal((await testKey({ provider: 'gemini', key: KEY, model: 'gemini-2.5-flash' }, { fetchImpl })).model, 'gemini-3.5-flash-lite');
  assert.equal(pickModel('gemini', ['gemini-2.5-flash', 'gemini-3.5-flash', 'gemini-3.5-pro']), 'gemini-3.5-flash');
  assert.equal(pickModel('gemini', []), '');
  assert.equal(pickModel('anthropic', ['a', 'b']), 'a');
});
