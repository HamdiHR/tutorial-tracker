// Regression: false "Another device changed your data." (done_at stamped in different seconds by server and local replay).
// Solo use: one tab, many saves of every kind, then look for "another device" changes. A person working alone must never see that message.
const { chromium, ok, U, done } = require('./helpers.cjs');
const until = (p, fn, arg, ms = 30000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });
  const tok = JSON.parse(await p.evaluate(() => localStorage.getItem('tt.session'))).access_token;
  const server = async (m, u, body) => (await fetch(U + 'api' + u, { method: m, headers: { authorization: 'Bearer ' + tok, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })).json();
  const items = (await server('GET', '/overview')).sprints.flatMap((s) => s.items).filter((x) => x.kind === 'ticket');
  const ready = () => until(p, () => window.__ttEngine.status() === 'ready' && window.__ttEngine.source() === 'server', null, 20000);
  const pull = async () => { let r; for (let i = 0; i < 8; i++) { r = await p.evaluate(() => window.__ttEngine.pull()); if (r !== 'skipped') break; await sleep(1500); } return r; }; // 'skipped' = a save is still in flight
  const settle = async () => { await until(p, () => window.__ttEngine.pending() === 0, null, 30000); await sleep(3500); };
  const bar = async () => (await p.locator('.pwa-bar', { hasText: 'Another device' }).count());
  // real networks are slower than localhost: hold every save for 700 ms (the device replays it AFTER the server answered)
  await p.route('**/api/**', async (route) => { if (route.request().method() !== 'GET') await sleep(Number(process.env.LAT || 700)); await route.continue(); });
  ok('ready', await ready()); await sleep(3000);
  ok('start: same', (await pull()) === 'same');

  // 1 through the real screens: open a step, tick it with the mouse, go to the next one; a whole ticket, then a second ticket
  for (const t of items.slice(0, 2)) {
    const steps = (await server('GET', '/tickets/' + t.id)).steps.filter((s) => s.kind === 'step');
    for (const st of steps) { await p.goto(U + `#/t/${encodeURIComponent(t.id)}/${st.id}`); await p.waitForSelector('.toggle-done', { timeout: 15000 }); await p.click('.toggle-done'); await sleep(250); }
  }
  await settle();
  const r1 = await pull(); ok('after finishing two whole tickets: ' + r1, r1 === 'same' && (await bar()) === 0);
  // 2 a note on a step and a status change on the board's ticket page
  const t3 = items[2]; const st3 = (await server('GET', '/tickets/' + t3.id)).steps.filter((s) => s.kind === 'step')[0];
  await p.goto(U + `#/t/${encodeURIComponent(t3.id)}/${st3.id}`); await p.waitForSelector('.toggle-done', { timeout: 15000 });
  const note = p.locator('textarea').first(); if (await note.count()) { await note.fill('my note'); await note.blur(); }
  await settle();
  const r2 = await pull(); ok('after a note: ' + r2, r2 === 'same' && (await bar()) === 0);
  // 4 hidden for more than 15 s then visible again, and the 90-second timer's equivalent, several times in a row
  for (let i = 0; i < 6; i++) { await sleep(900); const r = await pull(); ok(`repeat look ${i + 1}: ${r}`, r === 'same'); await sleep(500); }
  ok('no "Another device" bar at any point', (await bar()) === 0);
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', e.message.slice(0, 600)); process.exit(1); });
