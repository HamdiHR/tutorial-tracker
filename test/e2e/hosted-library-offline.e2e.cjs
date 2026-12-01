// Per-tutorial offline (phase 2c): a second tutorial opens from its stored pack, works with no network (saved on this device, kept across a reload),
// uploads when back online to the right tutorial, and tutorial #1 is untouched.
const { execFileSync } = require('node:child_process');
const { chromium, ok, U, done } = require('./helpers.cjs');
const until = (p, fn, arg, ms = 30000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
const psql = (sql, vars = {}) => execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'tt_test', ...Object.entries(vars).flatMap(([k, v]) => ['-v', `${k}=${v}`])], { input: sql, stdio: ['pipe', 'pipe', 'pipe'] });
const T2 = '00000000-0000-4000-8000-0000000000e2';
const pack = { schema: 1, title: 'Tiny tutorial', description: 'two sprints', sprints: [{ id: 'S1', title: 'First', ord: 1 }, { id: 'S2', title: 'Second', ord: 2 }],
  tickets: [{ id: 'S1-T01', sprint: 'S1', ord: 0, kind: 'ticket', title: 'Install', headingRaw: 'S1-T01 Install', steps: [{ key: 'a', ord: 0, kind: 'step', title: 'Download it', body: 'Get the file.' }, { key: 'b', ord: 1, kind: 'verify', title: 'Check', body: 'Run it.' }] },
    { id: 'S2-T01', sprint: 'S2', ord: 0, kind: 'ticket', title: 'Use', headingRaw: 'S2-T01 Use', steps: [{ key: 'a', ord: 0, kind: 'step', title: 'Try', body: 'Try it out.' }] }] };
(async () => {
  const b = await chromium.launch(); const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });
  const tok = JSON.parse(await p.evaluate(() => localStorage.getItem('tt.session'))).access_token;
  const uid = tok.split('.')[1];
  psql(`DELETE FROM tt_enrollments WHERE tutorial_id='${T2}'; DELETE FROM tt_tutorial_versions WHERE tutorial_id='${T2}'; DELETE FROM tt_tutorials WHERE id='${T2}';
        INSERT INTO tt_tutorials (id, owner_id, slug, title, description, latest_version) VALUES ('${T2}','${uid}','tiny','Tiny tutorial','two sprints',1);
        INSERT INTO tt_tutorial_versions (tutorial_id, version, pack, content_hash) VALUES ('${T2}',1,:'p'::jsonb,'h');
        INSERT INTO tt_enrollments (user_id, tutorial_id) VALUES ('${uid}','${T2}');`, { p: JSON.stringify(pack) });
  const server = async (m, u, body) => (await fetch(U + 'api' + u, { method: m, headers: { authorization: 'Bearer ' + tok, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })).json();
  await p.reload(); await p.waitForSelector('.tut-switch', { timeout: 15000 });
  await p.goto(U + '#/open/tiny');
  ok('engine loads the second tutorial from its pack', await until(p, (t) => window.__ttEngine?.status() === 'ready' && window.__ttEngine.tutorial() === t && window.__ttEngine.source() === 'server', T2));
  const localDone = () => p.evaluate((t) => window.__ttEngine.read(`/api/t/${t}/overview`), T2).then((o) => o?.totals?.stepsDone);
  ok('reads are answered on the device, from the pack (3 steps)', (await p.evaluate((t) => window.__ttEngine.read(`/api/t/${t}/overview`), T2))?.totals?.steps === 3);
  const stepId = (await server('GET', `/t/${T2}/tickets/S1-T01`)).steps[0].id;

  await ctx.setOffline(true);
  await p.goto(U + `#/t/S1-T01/${stepId}`); await p.waitForSelector('.toggle-done');
  await p.click('.toggle-done'); await p.waitForTimeout(500);
  ok('a tick made offline is waiting to upload', (await p.evaluate(() => window.__ttEngine.pending())) >= 1);
  ok('and shown at once from the device copy', (await localDone()) === 1);
  await p.reload(); await p.waitForSelector('#side, .hero2', { timeout: 20000 }).catch(() => {});
  ok('offline reload: engine starts the same tutorial from this device', await until(p, (t) => window.__ttEngine?.status() === 'ready' && window.__ttEngine.tutorial() === t && window.__ttEngine.source() === 'device', T2));
  ok('work survived the reload', (await localDone()) === 1);

  await ctx.setOffline(false);
  await p.evaluate(() => window.__ttEngine.flush());
  ok('uploads when back online', await until(p, () => window.__ttEngine.pending() === 0));
  const t2 = await server('GET', `/t/${T2}/overview`), t1 = await server('GET', '/overview');
  ok('the tick reached the second tutorial on the server', t2.totals.stepsDone === 1, JSON.stringify(t2.totals));
  ok('tutorial #1 is untouched', t1.totals.stepsDone === 0, JSON.stringify(t1.totals));
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', e.message.slice(0, 500)); process.exit(1); });
