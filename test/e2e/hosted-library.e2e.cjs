// Library and switcher: a second tutorial (built from a stored pack) appears, opens with its own data, and tutorial #1 is untouched.
const { execFileSync } = require('node:child_process');
const { chromium, ok, U, done } = require('./helpers.cjs');
const psql = (sql, vars = {}) => execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'tt_test', ...Object.entries(vars).flatMap(([k, v]) => ['-v', `${k}=${v}`])], { input: sql, stdio: ['pipe', 'pipe', 'pipe'] });
const T2 = '00000000-0000-4000-8000-0000000000e2';
const pack = { schema: 1, title: 'Tiny tutorial', description: 'two sprints', sprints: [{ id: 'S1', title: 'First', ord: 1 }, { id: 'S2', title: 'Second', ord: 2 }],
  tickets: [{ id: 'S1-T01', sprint: 'S1', ord: 0, kind: 'ticket', title: 'Install', headingRaw: 'S1-T01 Install', steps: [{ key: 'a', ord: 0, kind: 'step', title: 'Download it', body: 'Get the file.' }, { key: 'b', ord: 1, kind: 'verify', title: 'Check', body: 'Run it.' }] },
    { id: 'S2-T01', sprint: 'S2', ord: 0, kind: 'ticket', title: 'Use', headingRaw: 'S2-T01 Use', steps: [{ key: 'a', ord: 0, kind: 'step', title: 'Try', body: 'Try it out.' }] }] };
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport: { width: 1300, height: 900 } })).newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });
  ok('one tutorial: no switcher', (await p.locator('.tut-switch').count()) === 0);
  const tok = JSON.parse(await p.evaluate(() => localStorage.getItem('tt.session'))).access_token;
  const uid = tok.split('.')[1];
  psql(`DELETE FROM tt_enrollments WHERE tutorial_id='${T2}'; DELETE FROM tt_tutorial_versions WHERE tutorial_id='${T2}'; DELETE FROM tt_tutorials WHERE id='${T2}';
        INSERT INTO tt_tutorials (id, owner_id, slug, title, description, latest_version) VALUES ('${T2}','${uid}','tiny','Tiny tutorial','two sprints',1);
        INSERT INTO tt_tutorial_versions (tutorial_id, version, pack, content_hash) VALUES ('${T2}',1,:'p'::jsonb,'h');
        INSERT INTO tt_enrollments (user_id, tutorial_id) VALUES ('${uid}','${T2}');`, { p: JSON.stringify(pack) });
  await p.reload(); await p.waitForSelector('.tut-switch', { timeout: 15000 });
  ok('switcher shows tutorial #1', /Built-in/.test(await p.locator('.tut-switch strong').innerText()));
  const sprintsBefore = await p.locator('#side details.sprint').count();
  await p.click('.tut-switch'); await p.waitForSelector('.lib-card');
  ok('library lists both', (await p.locator('.lib-card').count()) === 2);
  await p.click('.lib-card:has-text("Tiny tutorial") .lib-open'); await p.waitForSelector('#side .tut-switch strong:has-text("Tiny tutorial")', { timeout: 15000 });
  await p.waitForFunction(() => document.querySelectorAll('#side details.sprint').length === 2, null, { timeout: 15000 });
  ok('second tutorial shows its own two sprints', (await p.locator('#side details.sprint').count()) === 2 && sprintsBefore > 2);
  await p.goto(U + '#/t/S1-T01'); await p.waitForSelector('text=Download it', { timeout: 15000 });
  ok('its step text comes from the pack', true);
  await p.reload(); await p.waitForSelector('#side .tut-switch strong:has-text("Tiny tutorial")', { timeout: 15000 }); await p.waitForSelector('text=Download it', { timeout: 15000 });
  ok('remembers the open tutorial after a reload', true);
  await p.goto(U + '#/library'); await p.click('.lib-card:not(.on) .lib-open'); await p.waitForFunction((n) => document.querySelectorAll('#side details.sprint').length === n, sprintsBefore, { timeout: 15000 });
  ok('back to tutorial #1', true);
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', e.message.slice(0, 400)); process.exit(1); });
