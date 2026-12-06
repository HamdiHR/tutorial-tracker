// The demo: example files and a simulated AI, no key, no request to any AI provider, failures on purpose.
const { chromium, ok, U, done } = require('./helpers.cjs');
const { execFileSync } = require('child_process');
execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'tt_test'], { input: "DELETE FROM tt_enrollments WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorial_versions WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorials WHERE id <> '00000000-0000-4000-8000-000000000001';", stdio: ['pipe', 'pipe', 'pipe'] });
(async () => {
  const b = await chromium.launch(); const errs = [], ext = [];
  const p = await (await b.newContext({ viewport: { width: 1300, height: 1000 }, acceptDownloads: true })).newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  p.on('request', (r) => { if (/googleapis|openrouter|anthropic/.test(r.url())) ext.push(r.url()); });
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });

  await p.click('#side a:has-text("Tutorials")'); await p.click('a[data-demo=home]'); await p.waitForSelector('.imp-demo');
  ok('demo button opens the import screen with the simulated AI already on', await p.locator('.imp-demo-ai input[type=checkbox]').isChecked());

  // 1. the example tutorial (4 files) imports as 4 sprints
  await p.click('button[data-demo=files]'); await p.waitForFunction(() => /4 sprints/.test(document.querySelector('.imp-head')?.innerText || ''), null, { timeout: 8000 });
  ok('example tutorial: 4 files, 4 sprints', (await p.locator('.imp-frow').count()) === 4);

  // 2. the zip download
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('button[data-demo=zip]')]);
  ok('example zip downloads', dl.suggestedFilename() === 'tutorial-example.zip');

  // 3. messy notes with the simulated AI (after a confirm, because files are loaded)
  p.once('dialog', (d) => d.accept());
  await p.click('button[data-demo=notes]');
  await p.waitForSelector('.imp-demo-ai select');
  await p.click('.imp-ai button:has-text("Structure this with AI")');
  await p.waitForSelector('.imp-ai button:has-text("Start the demo")');
  ok('demo estimate says no tokens are used', (await p.locator('.imp-ai').innerText()).includes('this one uses none'));
  await p.click('.imp-ai button:has-text("Start the demo")');
  await p.waitForSelector('.imp-ai :text("Simulated run")', { timeout: 15000 });
  const tree = await p.locator('.imp-tree').innerText();
  ok('AI result has the three weeks and keeps the text', /Week 1/.test(tree) && /Week 2/.test(tree) && /Week 3/.test(tree));
  ok('meter shows tokens and zero real tokens', /Real tokens used: 0/.test(await p.locator('.imp-ai').innerText()));

  // 4. provider down once: pauses, Resume finishes
  await p.click('.imp-ai button:has-text("Back to automatic structure")');
  await p.selectOption('.imp-demo-ai select', 'down');
  await p.click('.imp-ai button:has-text("Structure this with AI")'); await p.click('.imp-ai button:has-text("Start the demo")');
  await p.waitForSelector('.imp-ai button:has-text("Resume")', { timeout: 15000 });
  ok('paused with a clear message', (await p.locator('.imp-ai').innerText()).includes('Paused'));
  await p.click('.imp-ai button:has-text("Resume")');
  await p.waitForSelector('.imp-ai :text("Simulated run")', { timeout: 15000 });
  ok('resume finished the job', /1 failed on purpose/.test(await p.locator('.imp-ai').innerText()));

  // 5. wrong key scenario
  await p.click('.imp-ai button:has-text("Back to automatic structure")');
  await p.selectOption('.imp-demo-ai select', 'auth');
  await p.click('.imp-ai button:has-text("Structure this with AI")'); await p.click('.imp-ai button:has-text("Start the demo")');
  await p.waitForSelector('.imp-err', { timeout: 15000 });
  ok('wrong key shows its message', (await p.locator('.imp-ai .imp-err').innerText()).includes('refused the key'));

  ok('no request went to any AI provider', ext.length === 0, ext.join(','));
  ok('no page errors', errs.length === 0, errs.join(';'));
  await b.close(); done();
})().catch((e) => { console.error(e); process.exit(1); });
