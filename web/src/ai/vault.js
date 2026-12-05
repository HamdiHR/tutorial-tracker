// Where the person's AI key lives: only in this browser, never sent to our server.
// Modes: 'session' (memory only, gone when the tab closes), 'device' (encrypted with a non-extractable
// WebCrypto key kept in IndexedDB), 'passphrase' (encrypted with a key derived from a passphrase that is never stored).
// Storage and crypto are injected so the same code is tested in Node.

const ITER = 310000;
const enc = new TextEncoder(), dec = new TextDecoder();

export function idbStore(name = 'tt-ai') {
  const open = () => new Promise((res, rej) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => { const tx = db.transaction('kv', mode); const q = fn(tx.objectStore('kv')); tx.oncomplete = () => { db.close(); res(q?.result); }; tx.onerror = () => { db.close(); rej(tx.error); }; });
  };
  return { get: (k) => run('readonly', (s) => s.get(k)), set: (k, v) => run('readwrite', (s) => s.put(v, k)), del: (k) => run('readwrite', (s) => s.delete(k)) };
}

export function createVault({ store = idbStore(), subtle = globalThis.crypto?.subtle, rand = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n)) } = {}) {
  const mem = new Map(); // provider -> key, this tab only

  async function deviceKey() {
    let k = await store.get('devkey');
    if (!k) { k = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); await store.set('devkey', k); }
    return k;
  }
  async function passKey(pass, salt) {
    const base = await subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  const seal = async (k, text) => { const iv = rand(12); return { iv, ct: new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(text))) }; };

  return {
    /** Keeps the key for this tab and, unless mode is 'session', encrypted on this device. */
    async save(provider, key, { mode = 'device', passphrase = '' } = {}) {
      if (!provider || !key) throw new Error('Nothing to save.');
      if (!['session', 'device', 'passphrase'].includes(mode)) throw new Error('Unknown storage mode.');
      mem.set(provider, key);
      if (mode === 'session') { await store.del('rec:' + provider); return; }
      if (mode === 'passphrase') {
        if (String(passphrase).length < 8) throw new Error('Use a passphrase of at least 8 characters.');
        const salt = rand(16);
        await store.set('rec:' + provider, { mode, salt, iter: ITER, ...(await seal(await passKey(passphrase, salt), key)) });
      } else await store.set('rec:' + provider, { mode, ...(await seal(await deviceKey(), key)) });
    },
    /** {saved, mode, unlocked}: what exists for this provider, and whether the key is usable right now. */
    async status(provider) {
      const rec = await store.get('rec:' + provider);
      return { saved: !!rec, mode: rec?.mode || (mem.has(provider) ? 'session' : null), unlocked: mem.has(provider) };
    },
    /** The key if it is usable now; unlocks a device-mode record automatically; a passphrase record needs the passphrase. */
    async get(provider, passphrase) {
      if (mem.has(provider)) return mem.get(provider);
      const rec = await store.get('rec:' + provider);
      if (!rec) return null;
      let k;
      if (rec.mode === 'passphrase') {
        if (!passphrase) return null;
        k = await subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']).then((base) => subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: rec.salt, iterations: rec.iter }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']));
      } else k = await deviceKey();
      let text;
      try { text = dec.decode(await subtle.decrypt({ name: 'AES-GCM', iv: rec.iv }, k, rec.ct)); }
      catch { throw new Error(rec.mode === 'passphrase' ? 'Wrong passphrase.' : 'The saved key could not be read on this device. Remove it and add it again.'); }
      mem.set(provider, text);
      return text;
    },
    /** Forget the key in memory (the saved copy stays). */
    lock() { mem.clear(); },
    /** Forget everything for this provider, here and on disk. */
    async remove(provider) { mem.delete(provider); await store.del('rec:' + provider); },
  };
}

// Non-secret choices (provider, model). Plain localStorage is fine: no key is in here.
export function loadConfig(ls = globalThis.localStorage) {
  try { const c = JSON.parse(ls.getItem('tt.ai') || '{}'); return { provider: typeof c.provider === 'string' ? c.provider : '', models: c.models && typeof c.models === 'object' ? c.models : {}, mode: c.mode || 'device' }; }
  catch { return { provider: '', models: {}, mode: 'device' }; }
}
export function saveConfig(c, ls = globalThis.localStorage) { try { ls.setItem('tt.ai', JSON.stringify({ provider: c.provider || '', models: c.models || {}, mode: c.mode || 'device' })); } catch { /* storage blocked */ } }

export const vault = createVault();
