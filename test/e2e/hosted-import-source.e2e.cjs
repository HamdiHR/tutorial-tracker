// Import screen sources: a template, a web address (through the server's allowlist), refused addresses; then create from the fetched file.
const { chromium, ok, U, done } = require('./helpers.cjs');
const { execFileSync } = require('child_process');
execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'tt_test'], { input: "DELETE FROM tt_enrollments WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorial_versions WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorials WHERE id <> '00000000-0000-4000-8000-000000000001';", stdio: ['pipe', 'pipe', 'pipe'] });
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport: { width: 1300, height: 1000 } })).newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  p.on('dialog', (d) => d.accept());
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });
  await p.click('#side a:has-text("Tutorials")'); await p.click('a:has-text("New tutorial")'); await p.click('.imp-adv summary'); await p.waitForSelector('.imp-text');
  const head = async () => (await p.locator('.imp-head').innerText()).replace(/\s+/g, ' ');

  // template
  await p.selectOption('.imp-tpl', 'sample'); await p.waitForSelector('.imp-head');
  ok('the sample template loads and imports cleanly', /2 sprints.*4 tickets.*11 steps/.test(await head()) && /well structured/.test(await p.locator('.imp-conf').innerText()), await head());
  ok('the template picker goes back to its prompt', (await p.locator('.imp-tpl').inputValue()) === '');
  ok('the sample text is in the box', (await p.inputValue('.imp-text')).startsWith('# Git in an afternoon'));

  // refused addresses
  for (const [url, re] of [['https://evil.example/a.md', /not supported/], ['http://github.com/o/r/blob/main/a.md', /https/], ['hello', /web address/]]) {
    await p.fill('.imp-url', url); await p.click('button:has-text("Fetch")');
    await p.waitForFunction((t) => document.querySelector('.imp-err.small')?.textContent.length > 5, null, { timeout: 8000 });
    const msg = await p.locator('.imp-err.small').first().innerText();
    ok(`refused: ${url}`, re.test(msg), msg);
    ok('the text in the box is untouched by a refused address', (await p.inputValue('.imp-text')).startsWith('# Git in an afternoon'));
  }
  await p.fill('.imp-url', 'https://github.com/test/repo/blob/main/missing.md'); await p.click('button:has-text("Fetch")');
  await p.waitForFunction(() => /not found/i.test(document.querySelector('.imp-err.small')?.textContent || ''), null, { timeout: 8000 });
  ok('a missing file says so', true);

  // a good address (a github.com file page link is turned into the raw file)
  await p.fill('.imp-url', 'https://github.com/test/repo/blob/main/web-course.md'); await p.click('button:has-text("Fetch")');
  await p.waitForFunction(() => /2 tickets/.test(document.querySelector('.imp-head')?.innerText || '') && /Part 1/.test(document.querySelector('.imp-tree')?.innerText || ''), null, { timeout: 10000 });
  ok('the fetched file replaced the text (after the question)', (await p.inputValue('.imp-text')).startsWith('# Web course'));
  ok('status names the file that was loaded', /raw\.githubusercontent\.com\/test\/repo\/main\/web-course\.md/.test(await p.locator('.imp-actions ~ p, p.muted.small').allInnerTexts().then((a) => a.join(' '))));

  await p.click('button:has-text("Create tutorial")');
  await p.waitForSelector('#side .tut-switch strong:has-text("Web course")', { timeout: 20000 });
  ok('the tutorial from the web address was created and opened', true);
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', e.message.slice(0, 800)); process.exit(1); });
