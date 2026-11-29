// Two untested sync paths: (1) the server refuses a queued change -> it is not retried forever, it is listed as failed, and
// this device goes back to the server's version; (2) the login is rejected (401, e.g. it expired while offline) -> the change
// stays waiting (not lost, not marked failed) and uploads once the server accepts again.
const { chromium, ok, U, done } = require('./helpers.cjs');
const until = (p, fn, arg, ms = 30000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);

(async () => {
  const b = await chromium.launch(); const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });
  ok('engine ready online', await until(p, () => window.__ttEngine?.status() === 'ready' && window.__ttEngine.source() === 'server'));
  const tok = JSON.parse(await p.evaluate(() => localStorage.getItem('tt.session'))).access_token;
  const server = async (m, u, body) => { const r = await fetch(U + 'api' + u, { method: m, headers: { authorization: 'Bearer ' + tok, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };
  const tid = (await server('GET', '/overview')).sprints[0].items.find((x) => x.kind === 'ticket').id;
  const steps = (await server('GET', '/tickets/' + tid)).steps.filter((s) => s.kind === 'step');
  const doneCount = async () => (await server('GET', '/overview')).totals.stepsDone;
  const stats = () => p.evaluate(() => ({ pending: window.__ttEngine.pending(), failed: window.__ttEngine.failedList().length }));
  const open = async (s) => { await p.goto(U + `#/t/${encodeURIComponent(tid)}/${s.id}`); await p.waitForSelector('.toggle-done'); };
  const base = await doneCount();

  // ---- (1) server refuses the queued change
  await ctx.setOffline(true); await open(steps[0]); await p.click('.toggle-done');
  ok('change is waiting on the device', await until(p, () => window.__ttEngine.pending() === 1, null, 8000));
  await ctx.route('**/api/steps/**', (r) => r.request().method() === 'GET' ? r.continue() : r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Refused for the test' }) }));
  await ctx.setOffline(false); await p.evaluate(() => window.dispatchEvent(new Event('online')));
  ok('refused change leaves the queue and is listed as failed', await until(p, () => window.__ttEngine.pending() === 0 && window.__ttEngine.failedList().length === 1, null, 20000), JSON.stringify(await stats()));
  ok('server did not change', (await doneCount()) === base);
  ok('this device shows the server version again', await until(p, async (n) => (await window.__ttEngine.read('/api/overview'))?.totals?.stepsDone === n, base, 20000));
  await p.goto(U + '#/settings'); ok('Sync panel lists it', await until(p, () => /could not accept/.test(document.body.textContent), null, 8000));
  await p.click('text=Dismiss'); ok('Dismiss clears it', await until(p, () => window.__ttEngine.failedList().length === 0, null, 5000));
  await ctx.unroute('**/api/steps/**');

  // ---- (2) login rejected (401) while changes wait
  await ctx.setOffline(true); await open(steps[1]); await p.click('.toggle-done');
  ok('second change waiting', await until(p, () => window.__ttEngine.pending() === 1, null, 8000));
  await ctx.route('**/api/steps/**', (r) => r.request().method() === 'GET' ? r.continue() : r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'JWT expired' }) }));
  await ctx.setOffline(false); await p.evaluate(() => window.dispatchEvent(new Event('online')));
  await p.waitForTimeout(3000);
  const s2 = await stats();
  ok('401 keeps the change waiting, not failed', s2.pending >= 1 && s2.failed === 0, JSON.stringify(s2));
  ok('server still unchanged', (await doneCount()) === base);
  await ctx.unroute('**/api/steps/**'); await p.evaluate(() => window.__ttEngine.flush());
  ok('uploads once the server accepts', await until(p, () => window.__ttEngine.pending() === 0, null, 20000));
  ok('server has the change', (await doneCount()) === base + 1, String(await doneCount()));
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', String(e.stack || e).slice(0, 900)); process.exit(1); });
