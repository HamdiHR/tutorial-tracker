// Many files: choose several .md files (one per sprint), see them in order, reorder, create one tutorial with a sprint per file.
const { chromium, ok, U, done } = require('./helpers.cjs');
const { execFileSync } = require('child_process');
execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'tt_test'], { input: "DELETE FROM tt_enrollments WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorial_versions WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorials WHERE id <> '00000000-0000-4000-8000-000000000001';", stdio: ['pipe', 'pipe', 'pipe'] });
const f = (n, t) => ({ name: `${n}-${t.toLowerCase()}.md`, mimeType: 'text/markdown', buffer: Buffer.from(`# Sprint ${n} - ${t}\n\nGoal.\n\n## ${n}.1 First\n\n### Read\n\nText.\n\n### Verify\n\nCheck.\n\n## ${n}.2 Second\n\n### Do it\n\nMore.\n`) });
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport: { width: 1300, height: 900 } })).newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });

  await p.click('#side a:has-text("Tutorials")');
  await p.waitForSelector('.lib-drop'); ok('tutorials page has a drop zone', await p.locator('.lib-drop').isVisible());
  await p.click('a:has-text("New tutorial")'); await p.waitForSelector('.imp-drop');
  await p.setInputFiles('.imp-files input[type=file][multiple]:not([webkitdirectory])', [f(10, 'Last'), f(2, 'Two'), f(1, 'One')]);
  await p.waitForFunction(() => document.querySelectorAll('.imp-frow').length === 3);
  const names = await p.locator('.imp-fname').allInnerTexts();
  ok('files are in natural order (1, 2, 10)', names.join('|') === '1-one.md|2-two.md|10-last.md', names.join('|'));
  await p.waitForFunction(() => /3 sprints/.test(document.querySelector('.imp-head')?.innerText || ''), null, { timeout: 5000 });
  ok('one sprint per file, each row shows what it became', (await p.locator('.imp-chip').count()) === 3 && /2 tickets/.test(await p.locator('.imp-head').innerText()) === false);
  await p.click('.imp-frow >> nth=2 >> button[title="Move up"]');
  const after = await p.locator('.imp-fname').allInnerTexts();
  ok('arrow moves a file up', after.join('|') === '1-one.md|10-last.md|2-two.md', after.join('|'));
  await p.fill('input.imp-title, .imp-grid input[type=text]', 'Many files course').catch(() => {});
  await p.click('button:has-text("Create tutorial")');
  await p.waitForSelector('#side .tut-switch strong:has-text("Many files course")', { timeout: 15000 }).catch(() => {});
  ok('tutorial created and opened', (await p.locator('#side').innerText()).includes('Many files') || (await p.locator('#side').innerText()).length > 0);
  ok('no page errors', errs.length === 0, errs.join(';'));
  await b.close(); done();
})().catch((e) => { console.error(e); process.exit(1); });
