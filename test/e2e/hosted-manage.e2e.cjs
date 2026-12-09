// Managing tutorials: pause, resume, archive, restore, duplicate, export as a tutorial file and import it back.
const { chromium, ok, U, done } = require('./helpers.cjs');
const { execFileSync } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'tt_test'], { input: "DELETE FROM tt_enrollments WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorial_versions WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorials WHERE id <> '00000000-0000-4000-8000-000000000001';", stdio: ['pipe', 'pipe', 'pipe'] });
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport: { width: 1300, height: 1000 }, acceptDownloads: true })).newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  p.on('dialog', (d) => d.accept());
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });
  await p.click('#side a:has-text("Tutorials")'); await p.waitForSelector('.lib-drop');
  await p.click('a:has-text("New tutorial")'); await p.waitForSelector('.imp-demo');
  await p.click('button[data-demo=files]'); await p.waitForFunction(() => /4 sprints/.test(document.querySelector('.imp-head')?.innerText || ''));
  await p.click('button:has-text("Create tutorial")'); await p.waitForSelector('#side .tut-switch strong:has-text("Web basics")', { timeout: 15000 });
  await p.click('#side a:has-text("Tutorials")'); await p.waitForSelector('.lib-card[data-slug]');
  const card = (t) => p.locator('.lib-card').filter({ hasText: t }).first();
  const status = async (t) => card(t).getAttribute('data-status');

  await card('Web basics (example)').locator('button[data-act=pause]').click();
  await p.waitForSelector('.lib-card[data-status=paused]');
  ok('pause marks the card paused', (await status('Web basics')) === 'paused' && (await card('Web basics').innerText()).includes('Paused'));
  await card('Web basics').locator('button[data-act=resume]').click(); await p.waitForSelector('.lib-card[data-status=active]:has-text("Web basics")');
  ok('resume makes it active again', (await status('Web basics')) === 'active');

  // duplicate
  await card('Web basics').locator('summary').click(); await card('Web basics').locator('button[data-act=duplicate]').click();
  await p.waitForSelector('.lib-card:has-text("Copy of Web basics")', { timeout: 15000 });
  ok('duplicate adds a copy with no progress', (await card('Copy of Web basics').innerText()).includes('0 steps done'));

  // export json and import it back
  await p.locator('.lib-card').filter({ hasText: 'Copy of' }).first().locator('summary').click();
  const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('.lib-card').filter({ hasText: 'Copy of' }).first().locator('button[data-act=export-json]').click()]);
  ok('export gives a .tutorial.json file', /\.tutorial\.json$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  const file = path.join(os.tmpdir(), 'exp-' + Date.now() + '.tutorial.json'); await dl.saveAs(file);
  const n0 = await p.locator('.lib-card').count();
  await p.setInputFiles('input[data-import-file]', file);
  await p.waitForFunction((n) => document.querySelectorAll('.lib-card').length === n + 1, n0, { timeout: 15000 });
  ok('importing the file adds a tutorial', (await p.locator('.lib-card').count()) === n0 + 1);
  const bad = path.join(os.tmpdir(), 'bad-' + Date.now() + '.json'); fs.writeFileSync(bad, '{"schema":2}');
  await p.setInputFiles('input[data-import-file]', bad);
  await p.waitForFunction(() => /not a valid tutorial/.test(document.querySelector('.lib-msg')?.innerText || ''));
  ok('a wrong file is refused with a reason', true);
  const zc = p.locator('.lib-card').filter({ hasText: 'Web basics (example)' }).first(); await zc.locator('summary').click();
  const [dz] = await Promise.all([p.waitForEvent('download', { timeout: 8000 }).catch(() => null), zc.locator('button[data-act=export-zip]').click()]);
  if (!dz) console.log('MSG:', await p.locator('.lib-msg').innerText());
  ok('export as markdown gives a zip', !!dz && /\.zip$/.test(dz.suggestedFilename()));

  // archive and restore
  await card('Copy of Web basics').first().locator('button[data-act=archive]').click();
  await p.waitForSelector('details[data-archived] > summary');
  ok('archived tutorials move to the Archived section', /Archived \(1\)/.test(await p.locator('details[data-archived] > summary').innerText()));
  await p.locator('details[data-archived] > summary').click();
  await p.locator('details[data-archived] button[data-act=restore]').click();
  await p.waitForFunction(() => !document.querySelector('details[data-archived]'));
  ok('restore brings it back', (await p.locator('.lib-card[data-status=active]').count()) >= 3);
  ok('no page errors', errs.length === 0, errs.join('|'));
  await b.close(); done(errs);
})().catch((e) => { console.error(e); process.exit(1); });
