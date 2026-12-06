// The Studio map in the import preview: lanes and boxes from the example tutorial, select, rename, move, delete, back to the outline.
const { chromium, ok, U, done } = require('./helpers.cjs');
const { execFileSync } = require('child_process');
execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'tt_test'], { input: "DELETE FROM tt_enrollments WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorial_versions WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorials WHERE id <> '00000000-0000-4000-8000-000000000001';", stdio: ['pipe', 'pipe', 'pipe'] });
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport: { width: 1400, height: 1000 } })).newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });
  await p.click('#side a:has-text("Tutorials")'); await p.click('a:has-text("New tutorial")'); await p.waitForSelector('.imp-demo');
  await p.click('button[data-demo=files]'); await p.waitForFunction(() => /4 sprints/.test(document.querySelector('.imp-head')?.innerText || ''), null, { timeout: 8000 });

  await p.click('button[data-view=map]'); await p.waitForSelector('.map-board');
  ok('map: 4 lanes (one per file)', (await p.locator('.map-lane').count()) === 4);
  const boxes = await p.locator('.map-node').count();
  ok('map: a box per ticket (+ overview boxes)', boxes >= 8, String(boxes));
  ok('map: arrows are drawn', (await p.locator('.map-edge.order').count()) > 0 && (await p.locator('.map-edge.next').count()) === 3);
  ok('map: hint shown before anything is selected', (await p.locator('.map-details').innerText()).includes('Click a box'));

  await p.click('.map-node:has-text("Tags and structure")');
  ok('details show the clicked ticket', (await p.locator('.map-details[data-details=ticket]').innerText()).includes('Tags and structure'));
  await p.fill('.map-details input', 'Tags, the long way'); await p.click('.map-details button:has-text("Rename")');
  await p.waitForSelector('.map-node:has-text("Tags, the long way")');
  ok('rename shows on the map and counts as an edit', (await p.locator('.imp-bar').innerText()).includes('1 edit'));

  const order = () => p.locator('.map-lane >> nth=1').evaluate((l) => [...document.querySelectorAll('.map-node')].filter((n) => Math.abs(n.offsetLeft - l.offsetLeft) < 2).sort((a, c) => a.offsetTop - c.offsetTop).map((n) => n.dataset.ticket));
  const before = await order();
  await p.click('.map-node:has-text("Tags, the long way")'); await p.click('.map-details button[title="Move this ticket earlier"]');
  await p.waitForFunction(() => document.querySelector('.imp-bar')?.innerText.includes('2 edits'));
  const after = await order();
  ok('moving a ticket earlier changes the order in its lane', JSON.stringify(before) !== JSON.stringify(after), before + ' -> ' + after);

  await p.click('.map-lane:has-text("Styling")');
  ok('a sprint can be selected too', (await p.locator('.map-details[data-details=sprint]').innerText()).includes('Sprint 3'));
  await p.click('.map-details button[title="Move this sprint earlier"]');
  await p.waitForFunction(() => document.querySelector('.imp-bar')?.innerText.includes('3 edits'));
  const names = await p.locator('.map-lane b').allInnerTexts();
  ok('moving a sprint earlier changes the columns', names.indexOf('Sprint 2 - Styling') === 1, names.join('|'));

  await p.click('button[data-view=outline]'); await p.waitForSelector('.imp-tree');
  ok('the outline shows the same edits', (await p.locator('.imp-tree').textContent()).includes('Tags, the long way'));
  await p.click('button[data-view=map]'); await p.click('.map-node:has-text("Tags, the long way")'); await p.click('.map-details button:has-text("edit steps")');
  await p.waitForSelector('.imp-steps');
  ok('"edit steps" opens the ticket in the outline', (await p.locator('.imp-steps').first().innerText()).length > 0);

  await p.click('button[data-view=map]'); await p.click('button:has-text("Create tutorial")');
  await p.waitForSelector('#side .tut-switch strong:has-text("Web basics")', { timeout: 15000 });
  ok('the edited tutorial is created and opened', true);
  ok('no page errors', errs.length === 0, errs.join(';'));
  await b.close(); done();
})().catch((e) => { console.error(e); process.exit(1); });
