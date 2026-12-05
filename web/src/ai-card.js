// Settings > AI key: provider, key, model, where to keep it, "Test my key", remove.
import { h } from './dom.js';
import { PROVIDERS, PROVIDER_IDS, testKey } from './ai/providers.js';
import { vault, loadConfig, saveConfig } from './ai/vault.js';

const MODES = [
  ['device', 'Remember on this device (encrypted)'],
  ['passphrase', 'Remember with a passphrase (asked once per visit)'],
  ['session', 'Do not remember (gone when you close the tab)'],
];

export function aiCard(sec) {
  const cfg = loadConfig();
  const msg = h('p', { class: 'muted small', role: 'status' });
  const say = (t, bad) => { msg.textContent = t; msg.className = 'small ' + (bad ? 'err' : 'muted'); };
  const provider = h('select', { class: 'text-input', 'aria-label': 'AI provider' }, h('option', { value: '' }, 'Choose a provider…'), PROVIDER_IDS.map((id) => h('option', { value: id }, PROVIDERS[id].label)));
  provider.value = PROVIDER_IDS.includes(cfg.provider) ? cfg.provider : '';
  const key = h('input', { class: 'text-input', type: 'password', autocomplete: 'off', spellcheck: false, placeholder: 'Paste your key here', 'aria-label': 'AI key', name: 'ai-key' });
  const model = h('input', { class: 'text-input', type: 'text', autocomplete: 'off', spellcheck: false, placeholder: 'Model', 'aria-label': 'AI model', list: 'ai-models' });
  const models = h('datalist', { id: 'ai-models' });
  const mode = h('select', { class: 'text-input', 'aria-label': 'Where to keep the key' }, MODES.map(([v, t]) => h('option', { value: v }, t)));
  mode.value = cfg.mode;
  const pass = h('input', { class: 'text-input', type: 'password', autocomplete: 'off', placeholder: 'Passphrase (8+ characters, never stored)', 'aria-label': 'Passphrase' });
  const help = h('p', { class: 'muted small' });
  const state = h('p', { class: 'small', role: 'status' });
  const busy = (b) => [save, test, remove].forEach((x) => { x.disabled = b; });

  const current = () => ({ provider: provider.value, model: model.value.trim() || cfg.models[provider.value] || PROVIDERS[provider.value]?.defaultModel || '' });
  async function refresh() {
    const p = provider.value;
    pass.hidden = mode.value !== 'passphrase';
    help.textContent = p ? PROVIDERS[p].keyHelp : 'Your key stays in this browser. It is only ever sent to the provider you choose, never to Tutorial Tracker\'s server.';
    model.value = cfg.models[p] || PROVIDERS[p]?.defaultModel || '';
    model.placeholder = p === 'openrouter' ? 'A model ending in :free (press Test my key to list them)' : 'Model';
    if (!p) { state.textContent = ''; return; }
    const s = await vault.status(p);
    state.textContent = !s.saved && !s.unlocked ? 'No key saved for this provider.' : s.unlocked ? 'A key is ready to use' + (s.saved ? ' (saved on this device).' : ' in this tab only.') : 'A key is saved on this device' + (s.mode === 'passphrase' ? '; enter your passphrase to use it.' : '.');
  }
  async function keyNow() {
    const p = provider.value; if (!p) throw new Error('Choose a provider first.');
    const typed = key.value.trim();
    if (typed) return typed;
    const k = await vault.get(p, pass.value);
    if (!k) throw new Error(mode.value === 'passphrase' ? 'Enter your passphrase, or paste the key again.' : 'Paste your key first.');
    return k;
  }
  const remember = () => { cfg.provider = provider.value; cfg.mode = mode.value; if (provider.value) cfg.models[provider.value] = model.value.trim(); saveConfig(cfg); };

  const save = h('button', { class: 'btn primary', type: 'button', onClick: async () => {
    busy(true);
    try {
      const k = await keyNow(); remember();
      await vault.save(provider.value, k, { mode: mode.value, passphrase: pass.value });
      key.value = ''; pass.value = ''; say('Saved. The key is not shown again.'); await refresh();
    } catch (e) { say(e.message, true); } finally { busy(false); }
  } }, 'Save');
  const test = h('button', { class: 'btn', type: 'button', onClick: async () => {
    busy(true); say('Testing…');
    try {
      const k = await keyNow(); remember();
      const r = await testKey({ ...current(), key: k });
      models.replaceChildren(...r.models.slice(0, 200).map((m) => h('option', { value: m })));
      model.value = r.model; remember();
      say(`The key works with ${r.model}. ${r.models.length} model${r.models.length === 1 ? '' : 's'} available.`);
    } catch (e) { say(e.message, true); } finally { busy(false); }
  } }, 'Test my key');
  const remove = h('button', { class: 'btn', type: 'button', onClick: async () => {
    busy(true);
    try { if (provider.value) await vault.remove(provider.value); key.value = ''; pass.value = ''; say('Key removed from this device.'); await refresh(); }
    catch (e) { say(e.message, true); } finally { busy(false); }
  } }, 'Remove key');
  provider.addEventListener('change', () => { say(''); refresh(); });
  mode.addEventListener('change', () => { pass.hidden = mode.value !== 'passphrase'; });
  refresh();

  return sec('AI key (for importing tutorials with AI)',
    h('p', { class: 'muted' }, 'Optional. Lets the importer use an AI to structure free-form documents. You pay your provider (free tiers exist); Tutorial Tracker never sees your key.'),
    h('div', { class: 'col gap' }, provider, help, key, model, models, mode, pass,
      h('div', { class: 'row gap wrap' }, save, test, remove)),
    state, msg,
    h('p', { class: 'muted small' }, 'Tip: create a separate key for this app, with a spending limit, and remove it here when you stop using it. The key is never included in exports or backups.'));
}
