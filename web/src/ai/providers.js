// AI provider adapters. Pure request building and response parsing, plus one fetch wrapper.
// The person's key is only ever sent to the provider's own host, in a header (never in a URL), and never to our origin.
// Hosts here must match the connect-src list in vercel.json (test/ai-providers.test.js checks that).

export const PROVIDERS = {
  gemini: {
    label: 'Google Gemini (free tier available)',
    host: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-3.5-flash-lite',
    keyHelp: 'Create a key in Google AI Studio (aistudio.google.com, "Get API key"). The free tier needs no card.',
  },
  openrouter: {
    label: 'OpenRouter (free ":free" models available)',
    host: 'https://openrouter.ai',
    defaultModel: '',
    keyHelp: 'Create a key at openrouter.ai/keys. Models whose name ends in ":free" cost nothing; they are limited to 20 requests a minute and 50 a day (1000 a day once you have bought 10 credits).',
  },
  anthropic: {
    label: 'Anthropic (Claude API, paid)',
    host: 'https://api.anthropic.com',
    defaultModel: 'claude-haiku-5-5',
    keyHelp: 'Create a key in the Anthropic Console (console.anthropic.com). Set a monthly spending limit on it.',
  },
};
export const PROVIDER_IDS = Object.keys(PROVIDERS);

export class AiError extends Error {
  /** kind: auth | rate | server | network | bad_request | truncated | bad_output | cancelled */
  constructor(kind, message, extra = {}) { super(message); this.name = 'AiError'; this.kind = kind; Object.assign(this, extra); }
}

const need = (cfg) => {
  const p = PROVIDERS[cfg.provider];
  if (!p) throw new AiError('bad_request', 'Choose an AI provider first.');
  if (!cfg.key) throw new AiError('auth', 'Add your key first.');
  return p;
};

/** One request for a completion. messages = [{role:'system'|'user'|'assistant', content}]. Returns {url, init}. */
export function buildCompletion(cfg, messages, { maxTokens = 4096, json = true } = {}) {
  const p = need(cfg);
  const model = cfg.model || p.defaultModel;
  if (!model) throw new AiError('bad_request', 'Choose a model first.');
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const turns = messages.filter((m) => m.role !== 'system');
  const jsonHeaders = { 'content-type': 'application/json' };
  if (cfg.provider === 'gemini') {
    return {
      url: `${p.host}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      init: { method: 'POST', headers: { ...jsonHeaders, 'x-goog-api-key': cfg.key }, body: JSON.stringify({
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents: turns.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        generationConfig: { temperature: 0, maxOutputTokens: maxTokens, ...(json ? { responseMimeType: 'application/json' } : {}) },
      }) },
    };
  }
  if (cfg.provider === 'openrouter') {
    return {
      url: `${p.host}/api/v1/chat/completions`,
      init: { method: 'POST', headers: { ...jsonHeaders, authorization: 'Bearer ' + cfg.key }, body: JSON.stringify({
        model, temperature: 0, max_tokens: maxTokens, messages: [...(system ? [{ role: 'system', content: system }] : []), ...turns],
      }) },
    };
  }
  return {
    url: `${p.host}/v1/messages`,
    init: { method: 'POST', headers: { ...jsonHeaders, 'x-api-key': cfg.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }, body: JSON.stringify({
      model, max_tokens: maxTokens, temperature: 0, ...(system ? { system } : {}), messages: turns,
    }) },
  };
}

/** The model's text out of a provider response body. Throws AiError('truncated') when the answer was cut off. */
export function parseCompletion(provider, body) {
  if (provider === 'gemini') {
    const c = body?.candidates?.[0];
    const text = (c?.content?.parts || []).map((x) => x.text || '').join('');
    if (c?.finishReason === 'MAX_TOKENS') throw new AiError('truncated', 'The answer was cut off (too long).', { partial: text });
    if (!text) throw new AiError('bad_output', body?.promptFeedback?.blockReason ? 'The provider blocked this text: ' + body.promptFeedback.blockReason : 'The provider returned no text.');
    return text;
  }
  if (provider === 'openrouter') {
    const c = body?.choices?.[0];
    const text = c?.message?.content || '';
    if (c?.finish_reason === 'length') throw new AiError('truncated', 'The answer was cut off (too long).', { partial: text });
    if (!text) throw new AiError('bad_output', body?.error?.message || 'The provider returned no text.');
    return text;
  }
  const text = (body?.content || []).filter((x) => x.type === 'text').map((x) => x.text).join('');
  if (body?.stop_reason === 'max_tokens') throw new AiError('truncated', 'The answer was cut off (too long).', { partial: text });
  if (!text) throw new AiError('bad_output', 'The provider returned no text.');
  return text;
}

/** Turns an HTTP failure into an AiError. Never includes the request (so never the key). */
export function httpError(status, headers, bodyText) {
  let msg = '';
  try { const j = JSON.parse(bodyText); msg = j?.error?.message || j?.message || ''; } catch { /* not json */ }
  msg = String(msg || '').slice(0, 300);
  if (status === 401 || status === 403) return new AiError('auth', 'The provider refused the key' + (msg ? ': ' + msg : '.'), { status });
  if (status === 429) {
    // browsers hide Retry-After unless the provider exposes it; Gemini also puts the wait in the body ("retryDelay": "34s")
    let ra = Number(headers?.get?.('retry-after'));
    if (!(ra > 0)) { const m = String(bodyText).match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/); ra = m ? Number(m[1]) : NaN; }
    return new AiError('rate', 'The provider says you are going too fast (or used today\'s free allowance)' + (msg ? ': ' + msg : '.'), { status, retryAfterMs: Number.isFinite(ra) && ra > 0 ? Math.round(ra * 1000) : null });
  }
  if (status === 400 || status === 404 || status === 422) return new AiError('bad_request', 'The provider did not accept the request' + (msg ? ': ' + msg : ' (check the model name).'), { status });
  if (status >= 500) return new AiError('server', 'The provider had a problem (' + status + ').', { status });
  return new AiError('server', 'Unexpected answer from the provider (' + status + ').', { status });
}

const NETWORK = 'Could not reach the provider. You may be offline, or the provider blocks calls from a browser.';

/** Sends one request. fetchImpl and signal are injectable for tests and cancel. */
export async function send({ url, init }, { fetchImpl = fetch, signal } = {}) {
  let res;
  try { res = await fetchImpl(url, { ...init, signal, credentials: 'omit', referrerPolicy: 'no-referrer' }); }
  catch (e) { if (e?.name === 'AbortError') throw new AiError('cancelled', 'Cancelled.'); throw new AiError('network', NETWORK); }
  const text = await res.text().catch(() => '');
  if (!res.ok) throw httpError(res.status, res.headers, text);
  try { return JSON.parse(text); } catch { throw new AiError('bad_output', 'The provider answered with something that is not JSON.'); }
}

export async function complete(cfg, messages, opts = {}) {
  const body = await send(buildCompletion(cfg, messages, opts), opts);
  return parseCompletion(cfg.provider, body);
}

/** Pulls a JSON value out of model text: plain JSON, a fenced block, or the first {...}/[...] span. */
export function extractJson(text) {
  const t = String(text || '').trim();
  const tries = [t];
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) tries.push(fence[1].trim());
  const a = t.search(/[[{]/);
  if (a >= 0) { const end = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']')); if (end > a) tries.push(t.slice(a, end + 1)); }
  for (const s of tries) { try { return JSON.parse(s); } catch { /* next */ } }
  throw new AiError('bad_output', 'The answer was not valid JSON.');
}

/** completion then JSON; if the text is not JSON, asks once to repair it. */
export async function completeJson(cfg, messages, opts = {}) {
  const text = await complete(cfg, messages, { ...opts, json: true });
  try { return extractJson(text); } catch (e) {
    if (e.kind !== 'bad_output') throw e;
    const again = await complete(cfg, [...messages, { role: 'assistant', content: text.slice(0, 4000) }, { role: 'user', content: 'That was not valid JSON. Reply again with ONLY the corrected JSON value, nothing else.' }], { ...opts, json: true });
    return extractJson(again);
  }
}

/** Model names the key can use (also proves the key works and the browser may call the provider). [] if unknown. */
export async function listModels(cfg, opts = {}) {
  const p = need(cfg);
  const get = (url, headers) => send({ url, init: { method: 'GET', headers } }, opts);
  if (cfg.provider === 'gemini') {
    const b = await get(`${p.host}/v1beta/models?pageSize=200`, { 'x-goog-api-key': cfg.key });
    return (b.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => String(m.name).replace(/^models\//, ''));
  }
  if (cfg.provider === 'openrouter') {
    await get(`${p.host}/api/v1/key`, { authorization: 'Bearer ' + cfg.key }); // proves the key (the model list below is public)
    const b = await get(`${p.host}/api/v1/models`, {});
    return (b.data || []).map((m) => m.id).filter((id) => id.endsWith(':free'));
  }
  const b = await get(`${p.host}/v1/models?limit=100`, { 'x-api-key': cfg.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' });
  return (b.data || []).map((m) => m.id);
}

/** Best guess from a model list: for Gemini the newest cheap "flash-lite", then "flash"; otherwise the first. */
export function pickModel(provider, models) {
  if (!models.length) return '';
  if (provider !== 'gemini') return models[0];
  const ver = (m) => Number((m.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
  const best = (re) => models.filter((m) => re.test(m) && !/preview|exp|image|tts|live|thinking|audio/.test(m)).sort((a, b) => ver(b) - ver(a))[0];
  return best(/flash-lite/) || best(/flash/) || models[0];
}

/** "Test my key": lists models, then asks for a tiny JSON answer with the chosen model. */
export async function testKey(cfg, opts = {}) {
  const models = await listModels(cfg, opts);
  // Model names are retired often: if the chosen one is not offered to this key any more, pick a current one from the list.
  let model = cfg.model || PROVIDERS[cfg.provider].defaultModel;
  if (models.length && !models.includes(model)) model = pickModel(cfg.provider, models) || model;
  if (!model) throw new AiError('bad_request', 'The key works, but pick a model.');
  const ask = (m) => completeJson({ ...cfg, model: m }, [{ role: 'user', content: 'Reply with exactly this JSON and nothing else: {"ok":true}' }], { ...opts, maxTokens: 64 });
  let v;
  try { v = await ask(model); }
  catch (e) {
    // a model that is listed but refused (retired, or not open to this key): try the best other one once
    const other = e.kind === 'bad_request' ? pickModel(cfg.provider, models.filter((m) => m !== model)) : '';
    if (!other) throw e;
    model = other; v = await ask(model);
  }
  if (v?.ok !== true) throw new AiError('bad_output', 'The model answered, but not as asked. Try another model.');
  return { models, model };
}
