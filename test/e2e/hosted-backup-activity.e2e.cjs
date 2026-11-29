// Phase 6: per-task activity feed, and restore from a backup file (export -> change things -> restore puts them back).
const { chromium, ok, U, done } = require('./helpers.cjs');
const until = (p, fn, arg, ms = 30000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);

(async () => {
  const b = await chromium.launch(); const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });
  ok('engine ready', await until(p, () => window.__ttEngine.status() === 'ready' && window.__ttEngine.source() === 'server'));
  const tok = JSON.parse(await p.evaluate(() => localStorage.getItem('tt.session'))).access_token;
  const server = async (m, u, body) => { const r = await fetch(U + 'api' + u, { method: m, headers: { authorization: 'Bearer ' + tok, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => ({})) }; };
  const tid = (await server('GET', '/overview')).json.sprints[0].items.find((x) => x.kind === 'ticket').id;
  const steps = (await server('GET', '/tickets/' + tid)).json.steps.filter((s) => s.kind === 'step');
  const done$ = async () => (await server('GET', '/overview')).json.totals.stepsDone;

  // ---- activity feed in the drawer
  await server('POST', `/steps/${steps[0].id}/done`, { done: true }); await server('POST', `/steps/${steps[1].id}/done`, { done: true });
  await server('PUT', `/steps/${steps[1].id}/note`, { note: 'my note' });
  await p.evaluate(() => window.__ttEngine.invalidate()); await until(p, () => window.__ttEngine.status() === 'ready');
  await p.goto(U + '?t=' + tid); await p.waitForSelector('aside.drawer', { timeout: 15000 }); 
  await p.click('aside.drawer details.dr-act summary');
  ok('activity lists the ticks and the note', await until(p, () => { const t = document.querySelector('aside.drawer .dr-act')?.textContent || ''; return /Ticked/.test(t) && /Note saved/.test(t); }, null, 8000), await p.locator('aside.drawer .dr-act').textContent());
  await ctx.setOffline(true);
  await p.evaluate((id) => window.__ttEngine.enqueue(crypto.randomUUID(), 'PUT', `/api/tickets/${id}/note`, { note: 'x' }), tid);
  ok('a waiting change is shown as waiting', await until(p, () => /waiting to upload/.test(document.querySelector('aside.drawer .dr-act')?.textContent || ''), null, 6000));
  await ctx.setOffline(false); await until(p, () => window.__ttEngine.pending() === 0);
  await p.keyboard.press('Escape');

  // ---- backup + restore
  const before = await done$();
  const backup = await p.evaluate(() => window.__ttEngine.exportData());
  ok('backup has the ticked steps', backup.state.steps.filter((s) => s.done).length === before && before >= 2, String(before));
  await server('POST', `/steps/${steps[0].id}/done`, { done: false }); await server('POST', `/steps/${steps[1].id}/done`, { done: false });
  ok('data changed after the backup', (await done$()) === before - 2);

  const bad = await server('POST', '/restore', { state: { nope: 1 } });
  ok('a file that is not a backup is refused', bad.status === 400);
  const foreign = JSON.parse(JSON.stringify(backup.state)); foreign.steps.push({ t: 'NOPE-1', k: 'x', done: true });
  require('node:fs').writeFileSync('/tmp/tt-backup.json', JSON.stringify({ ...backup, state: foreign }));

  await p.goto(U + '#/settings'); await p.waitForSelector('text=Restore from a backup');
  p.once('dialog', (d) => d.accept());
  await p.setInputFiles('input[type=file][accept*=json]', '/tmp/tt-backup.json');
  ok('restore says what it did', await until(p, () => /Restored \d+ steps/.test(document.body.textContent), null, 10000), '');
  ok('the steps are back', (await done$()) === before, String(await done$()));
  ok('steps that are not in the tutorial were skipped', /1 skipped/.test(await p.locator('body').textContent()));
  ok('the engine reloaded and shows them too', await until(p, async (n) => (await window.__ttEngine.read('/api/overview'))?.totals?.stepsDone === n, before, 20000));
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', String(e.stack || e).slice(0, 900)); process.exit(1); });
