// The AI key stays in the browser: it is sent to the provider host only (in a header), never to our own origin,
// it is not readable in storage, it survives a reload (encrypted on this device) and "Remove key" erases it.
const { chromium, ok, U, done } = require('./helpers.cjs');
const KEY = 'AIzaSy-TEST-SECRET-KEY-1234567890';
(async () => {
  const b = await chromium.launch(); const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });

  // pretend to be Google's API (with the CORS headers a real one sends), and record every request the page makes
  const seen = []; const providerHits = [];
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
  p.on('request', (r) => seen.push({ url: r.url(), headers: r.headers(), body: r.postData() || '' }));
  await p.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const r = route.request();
    if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    providerHits.push({ url: r.url(), key: r.headers()['x-goog-api-key'] });
    const body = r.url().includes(':generateContent')
      ? { candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: 'STOP' }] }
      : { models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] };
    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  });

  await p.goto(U + '#/settings'); await p.waitForSelector('[aria-label="AI provider"]');
  await p.selectOption('[aria-label="AI provider"]', 'gemini');
  await p.fill('[aria-label="AI key"]', KEY);
  await p.click('text=Test my key');
  ok('test works', await p.waitForFunction(() => /The key works/.test(document.body.innerText), null, { timeout: 15000 }).then(() => true, () => false));
  ok('provider got the key in a header, on both calls', providerHits.length >= 2 && providerHits.every((h) => h.key === KEY) && providerHits.every((h) => !h.url.includes(KEY)));
  await p.click('button:has-text("Save")');
  ok('saved', await p.waitForFunction(() => /Saved/.test(document.body.innerText), null, { timeout: 10000 }).then(() => true, () => false));
  ok('field is emptied after saving', (await p.inputValue('[aria-label="AI key"]')) === '');

  const origin = new URL(U).origin;
  const ours = seen.filter((r) => r.url.startsWith(origin));
  ok('requests to our own origin were made (sanity)', ours.length > 0);
  ok('NO request to our origin contains the key (url, headers, body)', !ours.some((r) => JSON.stringify(r) .includes(KEY)));
  ok('only the provider host got it', seen.filter((r) => JSON.stringify(r).includes(KEY)).every((r) => r.url.startsWith('https://generativelanguage.googleapis.com/')));

  const stored = await p.evaluate(async () => {
    const ls = JSON.stringify({ ...localStorage }), ss = JSON.stringify({ ...sessionStorage });
    const idb = await new Promise((res) => { const r = indexedDB.open('tt-ai'); r.onsuccess = () => { const d = r.result; const tx = d.transaction('kv'); const s = tx.objectStore('kv'); const keys = s.getAllKeys(); const vals = s.getAll(); tx.oncomplete = () => { d.close(); res({ keys: keys.result, vals: vals.result.map((v) => (v && v.ct ? { mode: v.mode, ct: Array.from(v.ct), iv: Array.from(v.iv) } : { type: String(v) })) }); }; }; r.onerror = () => res(null); });
    return { ls, ss, idb };
  });
  ok('not in localStorage or sessionStorage', !stored.ls.includes(KEY) && !stored.ss.includes(KEY));
  ok('IndexedDB holds an encrypted record, not the key', stored.idb && stored.idb.keys.includes('rec:gemini') && !JSON.stringify(stored.idb).includes(KEY) && !JSON.stringify(stored.idb).includes(Buffer.from(KEY).toString('base64')));

  // after a reload the saved key is usable without typing it again
  await p.reload(); await p.waitForSelector('[aria-label="AI provider"]');
  ok('provider choice remembered', (await p.inputValue('[aria-label="AI provider"]')) === 'gemini');
  ok('says a key is saved', await p.waitForFunction(() => /key is saved on this device/.test(document.body.innerText), null, { timeout: 10000 }).then(() => true, () => false));
  providerHits.length = 0;
  await p.click('text=Test my key');
  ok('saved key works after reload', await p.waitForFunction(() => /The key works/.test(document.body.innerText), null, { timeout: 15000 }).then(() => true, () => false) && providerHits.every((h) => h.key === KEY));

  await p.click('text=Remove key');
  ok('removed', await p.waitForFunction(() => /Key removed/.test(document.body.innerText), null, { timeout: 10000 }).then(() => true, () => false));
  const left = await p.evaluate(() => new Promise((res) => { const r = indexedDB.open('tt-ai'); r.onsuccess = () => { const d = r.result; const tx = d.transaction('kv'); const k = tx.objectStore('kv').getAllKeys(); tx.oncomplete = () => { d.close(); res(k.result); }; }; }));
  ok('nothing left for gemini in IndexedDB', !left.includes('rec:gemini'));
  await p.click('text=Test my key');
  ok('after removing, testing asks for a key', await p.waitForFunction(() => /Paste your key first/.test(document.body.innerText), null, { timeout: 10000 }).then(() => true, () => false));
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', e.message.slice(0, 600)); process.exit(1); });
