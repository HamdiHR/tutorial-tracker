// The Today page: one card per active tutorial, numbers from each tutorial, Continue opens the right place, paused ones are left out, works offline from the last numbers.
const { chromium, ok, U, done } = require('./helpers.cjs');
const { execFileSync } = require('child_process');
execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'tt_test'], { input: "DELETE FROM tt_enrollments WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorial_versions WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorials WHERE id <> '00000000-0000-4000-8000-000000000001';", stdio: ['pipe', 'pipe', 'pipe'] });
(async () => {
  const b = await chromium.launch(); const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1300, height: 1000 } }); const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });
  ok('one tutorial: no Today entry yet', (await p.locator('#side a[href="#/today"]').count()) === 0);
  await p.click('#side a[href="#/library"]'); await p.waitForSelector('.lib-drop');
  await p.click('a:has-text("New tutorial")'); await p.waitForSelector('.imp-demo');
  await p.click('button[data-demo=files]'); await p.waitForFunction(() => /4 sprints/.test(document.querySelector('.imp-head')?.innerText || ''));
  await p.click('button:has-text("Create tutorial")'); await p.waitForSelector('#side .tut-switch strong:has-text("Web basics")', { timeout: 15000 });
  // tick one step in the new tutorial
  await p.waitForSelector('.tree a[href^="#/t/"]', { state: 'attached' }); const href = await p.locator('.tree a[href^="#/t/"]').first().getAttribute('href'); await p.goto(U + href); await p.waitForSelector('.toggle-done'); await p.click('.toggle-done');
  await p.waitForTimeout(800);
  await p.waitForSelector('#side a[href="#/today"]'); await p.click('#side a[href="#/today"]');
  await p.waitForSelector('.today-card', { timeout: 15000 });
  await p.waitForFunction(() => document.querySelectorAll('.today-card').length === 2);
  ok('a card per active tutorial', true);
  const web = p.locator('.today-card[data-slug]').filter({ hasText: 'Web basics' });
  await p.waitForFunction(() => /1 done today/.test([...document.querySelectorAll('.today-card')].map((c) => c.innerText).join('|')), null, { timeout: 15000 });
  ok('steps done today are counted for the right tutorial', /1 done today/.test(await web.innerText()));
  ok('the top line adds them up', (await p.locator('.today-head .today-stat strong').first().innerText()) === '1');
  const me = await p.locator('[data-me]').innerText();
  ok('one global level card adds XP of all tutorials', /Level 1 · Rookie/.test(me) && /10 XP in all tutorials/.test(me) && /No tutorial has a plan yet/.test(me), me.replace(/\s+/g, ' '));
  ok('each card shows its own XP', /Lv 1 · 10 XP/.test(await web.innerText()));
  await web.locator('a[data-continue]').click(); await p.waitForSelector('#side .tut-switch strong:has-text("Web basics")');
  await p.waitForFunction(() => /#\/t\//.test(location.hash), null, { timeout: 8000 }).catch(() => {}); ok('Continue opens that tutorial at the ticket', /#\/t\//.test(p.url()), p.url());
  // pause the other one: it leaves the page
  await p.click('#side a[href="#/library"]'); await p.waitForSelector('.lib-card');
  await p.locator('.lib-card').filter({ hasText: 'Web basics' }).locator('button[data-act=pause]').click(); await p.waitForSelector('.lib-card[data-status=paused]');
  await p.goto(U + '#/today'); await p.waitForSelector('.today-card');
  ok('a paused tutorial is not on the Today page', (await p.locator('.today-card:has-text("Web basics")').count()) === 0 && /1 paused tutorial/.test(await p.locator('.today').innerText()));
  await p.locator('.today a[href="#/library"]').click(); await p.waitForSelector('.lib-card'); await p.locator('.lib-card').filter({ hasText: 'Web basics' }).locator('button[data-act=resume]').click(); await p.waitForSelector('.lib-card[data-status=active]:has-text("Web basics")');
  // a refresh straight on the Today page keeps a usable sidebar
  await p.goto(U + '#/today'); await p.waitForSelector('.today-card'); await p.reload(); await p.waitForSelector('.today-card');
  await p.waitForSelector('#side a[href="#/board"]', { timeout: 15000 });
  ok('refresh on Today: the same full sidebar as when navigating', (await p.locator('#side a[href="#/library"]').count()) >= 1 && (await p.locator('#side a[href="#/today"].on').count()) === 1 && (await p.locator('#side a[href="#/timeline"]').count()) === 1);
  await p.goto(U + '#/library'); await p.reload(); await p.waitForSelector('.lib-card');
  await p.waitForSelector('#side a[href="#/board"]', { timeout: 15000 });
  ok('refresh on Tutorials: the same full sidebar', (await p.locator('#side a[href="#/today"]').count()) === 1 && (await p.locator('#side a[href="#/timeline"]').count()) === 1);
  // offline: last numbers come from this device
  await p.goto(U + '#/today'); await p.waitForFunction(() => document.querySelectorAll('.today-card').length === 2); await p.waitForTimeout(600);
  await ctx.setOffline(true); await p.evaluate(() => { location.hash = '#/library'; }); await p.evaluate(() => { location.hash = '#/today'; });
  await p.waitForSelector('.today-card', { timeout: 10000 });
  ok('offline: the page still shows the saved numbers', (await p.locator('.today-card').count()) === 2 && /1 done today/.test(await p.locator('.today').innerText()));
  ok('no page errors', errs.length === 0, errs.join('|'));
  await b.close(); done(errs);
})().catch((e) => { console.error(e); process.exit(1); });
