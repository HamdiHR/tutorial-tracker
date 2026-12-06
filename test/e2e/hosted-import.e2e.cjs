// Create a tutorial from markdown in the browser: paste or pick a file, preview, change the structure, create, open, work in it.
const { chromium, ok, U, done } = require('./helpers.cjs');
const { execFileSync } = require('child_process');
// the test database is shared between files: start from the built-in tutorial only
execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'tt_test'], { input: "DELETE FROM tt_enrollments WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorial_versions WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorials WHERE id <> '00000000-0000-4000-8000-000000000001';", stdio: ['pipe', 'pipe', 'pipe'] });
const MD = '# Learn Docker\n\nWelcome to the course.\n\n## Basics\n\n### Install\n\n#### Download\n\nGet it.\n\n#### ✅ Verify\n\nRun `docker -v`.\n\n### Run a container\n\nRun `docker run hello-world`.\n\n## Images\n\n### Build\n\nWrite a Dockerfile.\n';
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport: { width: 1300, height: 900 } })).newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });

  await p.click('#side a:has-text("Tutorials")'); await p.click('a:has-text("New tutorial")'); await p.click('.imp-adv summary'); await p.waitForSelector('.imp-text');
  ok('empty page explains itself and cannot create', (await p.locator('.imp-out').innerText()).includes('Add some files') && await p.locator('button:has-text("Create tutorial")').isDisabled());

  await p.fill('.imp-text', 'just a few words with no headings at all');
  await p.waitForSelector('.imp-conf.low', { timeout: 5000 });
  ok('no headings: low confidence and a warning, but it can still be created', (await p.locator('.imp-warn').innerText()).includes('no headings') && await p.locator('button:has-text("Create tutorial")').isEnabled());

  await p.fill('.imp-text', MD);
  await p.waitForSelector('.imp-conf.good, .imp-conf.mid', { timeout: 5000 });
  const head = await p.locator('.imp-head').innerText();
  ok('preview counts: 2 sprints, 3 tickets (+1 reading only), 5 steps', /2 sprints/.test(head) && /3 tickets/.test(head) && /\+1 reading only/.test(head), head);
  ok('tree shows the sprint names', (await p.locator('.imp-tree').innerText()).includes('Basics') && (await p.locator('.imp-tree').innerText()).includes('Images'));
  ok('explains which heading is which', (await p.locator('.imp-out').innerText()).includes('Sprints = heading 2'));

  // change the structure: tickets = heading 2, steps = heading 3, no sprints
  await p.click('.imp-adv:has-text("Change how headings") summary');
  await p.selectOption('.imp-sel:has-text("Sprints") select', '0'); await p.selectOption('.imp-sel:has-text("Tickets") select', '2'); await p.selectOption('.imp-sel:has-text("Steps") select', '3');
  await p.waitForFunction(() => /1 sprint\b/.test(document.querySelector('.imp-head')?.innerText || ''), null, { timeout: 5000 });
  ok('custom structure applies', /2 tickets/.test(await p.locator('.imp-head').innerText()));
  await p.selectOption('.imp-sel:has-text("Sprints") select', 'auto'); await p.selectOption('.imp-sel:has-text("Tickets") select', 'auto'); await p.selectOption('.imp-sel:has-text("Steps") select', 'auto');
  await p.waitForFunction(() => /2 sprints/.test(document.querySelector('.imp-head')?.innerText || ''), null, { timeout: 5000 });

  // a file works too, then back to the pasted text
  await p.setInputFiles('.imp-files input[type=file][multiple]:not([webkitdirectory])', { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('## One\n\nfirst\n\n## Two\n\nsecond\n') });
  await p.waitForFunction(() => /2 tickets/.test(document.querySelector('.imp-head')?.innerText || ''), null, { timeout: 5000 });
  ok('a chosen file is read and listed', (await p.locator('.imp-frow').count()) === 1 && (await p.locator('.imp-frow').innerText()).includes('notes.md'));
  await p.fill('.imp-text', MD); await p.waitForFunction(() => /2 sprints/.test(document.querySelector('.imp-head')?.innerText || ''), null, { timeout: 5000 });

  await p.fill('.imp-title', 'Docker in a day');
  await p.click('button:has-text("Create tutorial")');
  await p.waitForSelector('#side .tut-switch strong:has-text("Docker in a day")', { timeout: 20000 });
  ok('created: the new tutorial is open and named', true);
  await p.waitForFunction(() => document.querySelectorAll('#side details.sprint').length === 2, null, { timeout: 15000 });
  ok('its two sprints are in the sidebar', true);
  await p.goto(U + '#/t/S1-install'); await p.waitForSelector('text=Get it.', { timeout: 15000 });
  ok('step text from the document is shown', await p.locator('text=Get it.').count() > 0);
  await p.reload(); await p.waitForSelector('#side .tut-switch strong:has-text("Docker in a day")', { timeout: 20000 });
  ok('still open after a reload', true);
  await p.waitForTimeout(1500); // let the ticket view finish its own redirects before leaving it
  await p.evaluate(() => { location.hash = '#/library'; }); await p.waitForFunction(() => document.querySelectorAll('.lib-card').length >= 2, null, { timeout: 15000 });
  ok('library lists both tutorials', (await p.locator('.lib-card').count()) === 2);
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', e.message.slice(0, 600)); process.exit(1); });
