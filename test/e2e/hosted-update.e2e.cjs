// Update an existing tutorial: the Update button, download as markdown, version 2 of the example, what changes, the map marks, confirm, new version.
const { chromium, ok, U, done } = require('./helpers.cjs');
const { execFileSync } = require('child_process');
execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'tt_test'], { input: "DELETE FROM tt_enrollments WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorial_versions WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorials WHERE id <> '00000000-0000-4000-8000-000000000001';", stdio: ['pipe', 'pipe', 'pipe'] });
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true })).newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });

  // make tutorial v1 from the example
  await p.click('#side a:has-text("Tutorials")'); await p.waitForSelector('.lib-drop');
  ok('the built-in tutorial has no Update button', (await p.locator('a[data-update]').count()) === 0);
  await p.click('a:has-text("New tutorial")'); await p.waitForSelector('.imp-demo');
  await p.click('button[data-demo=files]'); await p.waitForFunction(() => /4 sprints/.test(document.querySelector('.imp-head')?.innerText || ''), null, { timeout: 8000 });
  await p.click('button:has-text("Create tutorial")'); await p.waitForSelector('#side .tut-switch strong:has-text("Web basics")', { timeout: 15000 });

  // update it
  await p.click('#side a:has-text("Tutorials")'); await p.waitForSelector('a[data-update]');
  ok('library card shows its version', (await p.locator('.lib-card[data-slug]').filter({ hasText: 'Web basics' }).innerText()).includes('version 1'));
  await p.click('a[data-update]'); await p.waitForSelector('h1:has-text("Update Web basics")');
  ok('update screen says which version it is at', (await p.locator('.imp p').first().innerText()).includes('version 1'));
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('button[data-demo=current]')]);
  ok('current tutorial downloads as a zip', /\.zip$/.test(dl.suggestedFilename()), dl.suggestedFilename());

  // dropping the same files back changes nothing
  await p.click('button[data-demo=v2]'); await p.waitForSelector('.imp-diff[data-diff=changes]', { timeout: 8000 });
  const diff = await p.locator('.imp-diff').innerText();
  ok('diff says version 1 → 2', diff.includes('version 1 → 2'), diff.slice(0, 80));
  ok('diff counts: new sprint, a removed ticket, renamed ticket', /＋ sprints 1/.test(diff) && /− removed 1/.test(diff) && /✎ renamed 1/.test(diff), diff.replace(/\s+/g, ' ').slice(0, 200));
  await p.click('button[data-view=map]'); await p.waitForSelector('.map-board');
  ok('map marks new and changed tickets', (await p.locator('.map-node.mk-added').count()) >= 1 && (await p.locator('.map-node.mk-changed, .map-node.mk-renamed').count()) >= 2);

  let msg = ''; p.once('dialog', (d) => { msg = d.message(); d.accept(); });
  const reloaded = p.waitForEvent('load', { timeout: 20000 });
  await p.click('button:has-text("Update tutorial")');
  await reloaded;
  ok('confirm names the new version', /version 2/.test(msg), msg);
  await p.waitForSelector('#side .tut-switch strong:has-text("Web basics")', { timeout: 15000 });
  await p.click('#side a:has-text("Tutorials")'); await p.waitForSelector('a[data-update]');
  ok('library now shows version 2', (await p.locator('.lib-card[data-slug]').filter({ hasText: 'Web basics' }).innerText()).includes('version 2'));
  await p.click('a[data-update]'); await p.waitForSelector('h1:has-text("Update Web basics")');
  ok('update screen is now at version 2', (await p.locator('.imp p').first().innerText()).includes('version 2'));
  ok('no page errors', errs.length === 0, errs.join(';'));
  await b.close(); done();
})().catch((e) => { console.error(e); process.exit(1); });
