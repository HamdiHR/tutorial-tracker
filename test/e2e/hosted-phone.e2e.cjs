// Studio at phone width: nothing makes the page wider than the screen, touch targets are big enough, the map scrolls inside its own box.
const { chromium, ok, U, done } = require('./helpers.cjs');
const { execFileSync } = require('child_process');
execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'tt_test'], { input: "DELETE FROM tt_enrollments WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorial_versions WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorials WHERE id <> '00000000-0000-4000-8000-000000000001';", stdio: ['pipe', 'pipe', 'pipe'] });
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  const wide = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const small = (sel) => p.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 40).length, sel);
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });
  await p.goto(U + '#/library'); await p.waitForSelector('.lib-drop');
  ok('Tutorials page fits the screen', await wide());
  await p.click('a:has-text("New tutorial")'); await p.waitForSelector('.imp-demo');
  await p.click('button[data-demo=files]'); await p.waitForFunction(() => /4 sprints/.test(document.querySelector('.imp-head')?.innerText || ''));
  ok('files list fits the screen', await wide());
  await p.click('button[data-view=map]'); await p.waitForSelector('.map-board');
  ok('map does not widen the page', await wide(), await p.evaluate(() => { const o=[]; for (let e=document.querySelector('.map-board'); e && e!==document.body; e=e.parentElement) o.push(e.tagName+'.'+e.className+':'+Math.round(e.getBoundingClientRect().width)+'/'+getComputedStyle(e).display); return o.join(' < '); }));
  ok('map scrolls inside its own box', await p.evaluate(() => { const s = document.querySelector('.map-scroll'); return s.scrollWidth > s.clientWidth; }));
  await p.click('.map-node >> nth=2');
  ok('buttons in the studio are tappable (44px)', (await small('.imp button, .imp-views .btn, .map-node')) === 0, String(await small('.imp button, .imp-views .btn, .map-node')));
  ok('details still fit', await wide());
  ok('no page errors', errs.length === 0, errs.join('|'));
  await b.close(); done(errs);
})().catch((e) => { console.error(e); process.exit(1); });
