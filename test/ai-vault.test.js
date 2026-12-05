import test from 'node:test';
import assert from 'node:assert/strict';
import { createVault, loadConfig, saveConfig } from '../web/src/ai/vault.js';

// An in-memory stand-in for IndexedDB. Like IndexedDB it stores CryptoKey objects as they are.
const memStore = () => { const m = new Map(); return { m, get: async (k) => m.get(k), set: async (k, v) => void m.set(k, v), del: async (k) => void m.delete(k) }; };
const KEY = 'sk-test-SECRET-123';
const dump = (m) => JSON.stringify([...m.entries()].map(([k, v]) => [k, v && v.ct ? { ...v, ct: [...v.ct], iv: [...v.iv], salt: v.salt && [...v.salt] } : String(v)]));

test('device mode: stored encrypted, usable after a "reload" (new vault, same store)', async () => {
  const store = memStore();
  await createVault({ store }).save('gemini', KEY, { mode: 'device' });
  assert.ok(!dump(store.m).includes(KEY), 'plain key must not be stored');
  assert.ok(!dump(store.m).includes(Buffer.from(KEY).toString('base64')));
  const dk = store.m.get('devkey');
  assert.equal(dk.extractable, false, 'device key must be non-extractable');
  const v2 = createVault({ store });
  assert.deepEqual(await v2.status('gemini'), { saved: true, mode: 'device', unlocked: false });
  assert.equal(await v2.get('gemini'), KEY);
  assert.equal((await v2.status('gemini')).unlocked, true);
});

test('passphrase mode: needs the passphrase, wrong one fails, nothing readable stored', async () => {
  const store = memStore();
  await createVault({ store }).save('openrouter', KEY, { mode: 'passphrase', passphrase: 'correct horse battery' });
  assert.ok(!dump(store.m).includes(KEY));
  assert.ok(!dump(store.m).includes('correct horse'));
  const v = createVault({ store });
  assert.equal(await v.get('openrouter'), null);
  await assert.rejects(v.get('openrouter', 'wrong passphrase!'), /Wrong passphrase/);
  assert.equal(await v.get('openrouter', 'correct horse battery'), KEY);
});

test('passphrase must be long enough; unknown mode refused', async () => {
  const v = createVault({ store: memStore() });
  await assert.rejects(v.save('gemini', KEY, { mode: 'passphrase', passphrase: 'short' }), /at least 8/);
  await assert.rejects(v.save('gemini', KEY, { mode: 'plain' }), /Unknown/);
});

test('session mode: memory only, nothing on disk, gone after a new vault', async () => {
  const store = memStore();
  const v = createVault({ store });
  await v.save('anthropic', KEY, { mode: 'session' });
  assert.equal(store.m.size, 0);
  assert.equal(await v.get('anthropic'), KEY);
  assert.equal(await createVault({ store }).get('anthropic'), null);
});

test('lock forgets memory; remove deletes the saved copy; a different device key cannot read', async () => {
  const store = memStore();
  const v = createVault({ store });
  await v.save('gemini', KEY, { mode: 'device' });
  v.lock();
  assert.equal((await v.status('gemini')).unlocked, false);
  assert.equal(await v.get('gemini'), KEY);
  const other = memStore(); other.m.set('rec:gemini', store.m.get('rec:gemini'));
  await assert.rejects(createVault({ store: other }).get('gemini'), /could not be read/);
  await v.remove('gemini');
  assert.deepEqual(await v.status('gemini'), { saved: false, mode: null, unlocked: false });
  assert.equal(await v.get('gemini'), null);
});

test('config holds choices only, never a key', () => {
  const ls = { d: {}, getItem(k) { return this.d[k] ?? null; }, setItem(k, v) { this.d[k] = v; } };
  assert.deepEqual(loadConfig(ls), { provider: '', models: {}, mode: 'device' });
  saveConfig({ provider: 'gemini', models: { gemini: 'm' }, mode: 'session', key: KEY }, ls);
  assert.ok(!ls.d['tt.ai'].includes(KEY));
  assert.deepEqual(loadConfig(ls), { provider: 'gemini', models: { gemini: 'm' }, mode: 'session' });
  ls.d['tt.ai'] = '{broken';
  assert.equal(loadConfig(ls).provider, '');
});
