// Review editor in the import screen: rename, delete, edit text (safely), reorder, merge, undo, then create and check what was saved.
const { chromium, ok, U, done } = require('./helpers.cjs');
const { execFileSync } = require('child_process');
// the test database is shared between files: start from the built-in tutorial only
execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'tt_test'], { input: "DELETE FROM tt_enrollments WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorial_versions WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'; DELETE FROM tt_tutorials WHERE id <> '00000000-0000-4000-8000-000000000001';", stdio: ['pipe', 'pipe', 'pipe'] });
const MD = '# Learn Docker\n\n## Basics\n\n### Install\n\n#### Download\n\nGet it.\n\n#### ✅ Verify\n\nRun `docker -v`.\n\n### Run a container\n\nRun `docker run hello-world`.\n\n## Images\n\n### Build\n\nWrite a Dockerfile.\n';
const EVIL = '<img src=x onerror="window.__pwn=1"> <script>window.__pwn=2</script> [x](javascript:window.__pwn=3)';
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport: { width: 1300, height: 1000 } })).newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });
  await p.click('#side a:has-text("Tutorials")'); await p.click('a:has-text("New tutorial")'); await p.click('.imp-adv summary'); await p.waitForSelector('.imp-text');
  await p.fill('.imp-text', MD); await p.waitForSelector('.imp-sprint');
  const sp1 = '.imp-sprint[data-sprint="1"]', sp2 = '.imp-sprint[data-sprint="2"]';
  const head = async () => (await p.locator('.imp-head').innerText()).replace(/\s+/g, ' ');
  const names = async () => p.locator('.imp-sprint > summary .imp-name').allInnerTexts();
  ok('starts with 2 sprints, 3 tickets, 4 steps', /2 sprints.*3 tickets.*4 steps/.test(await head()), await head());

  // rename a sprint
  await p.click(`${sp1} > summary [aria-label="Rename"]`); await p.fill(`${sp1} .imp-rename`, 'Fundamentals'); await p.press(`${sp1} .imp-rename`, 'Enter');
  await p.waitForFunction(() => document.querySelector('.imp-sprint .imp-name')?.textContent === 'Fundamentals');
  ok('sprint renamed', (await names())[0] === 'Fundamentals');
  ok('the edit is counted and can be undone', (await p.locator('.imp-bar').innerText()).includes('1 edit so far'));

  // open the sprint and a ticket, delete a step
  await p.click(`${sp1} > summary strong`); await p.waitForSelector(`${sp1} [data-ticket="S1-install"]`, { state: 'visible' });
  await p.click(`${sp1} [data-ticket="S1-install"] > details > summary strong`); await p.waitForSelector('[data-ticket="S1-install"] [data-step="verify"]');
  await p.click('[data-ticket="S1-install"] [data-step="verify"] [aria-label="Delete step"]');
  await p.waitForFunction(() => /3 steps/.test(document.querySelector('.imp-head').innerText));
  ok('step deleted: 3 steps left', true);
  ok('the last step of a ticket cannot be deleted', await (async () => {
    await p.click('[data-ticket="S1-install"] [data-step="download"] [aria-label="Delete step"]');
    await p.waitForSelector('.imp-warn[role=status]'); return (await p.locator('.imp-warn[role=status]').innerText()).includes('at least one step') && /3 steps/.test(await head());
  })());

  // edit text: hostile input is shown inert in the preview, and saved as plain text data
  await p.click('[data-ticket="S1-install"] [data-step="download"] [aria-label="Edit the text of this step"]'); await p.waitForSelector('.imp-body');
  await p.fill('.imp-body', 'New text. ' + EVIL);
  await p.waitForFunction(() => document.querySelector('.imp-prev')?.textContent.includes('New text.'));
  await p.waitForTimeout(400);
  const evil = await p.evaluate(() => ({ pwn: window.__pwn, img: document.querySelectorAll('.imp-prev img[onerror], .imp-prev script').length, js: document.querySelectorAll('.imp-prev a[href^="javascript"]').length, on: [...document.querySelectorAll('.imp-prev *')].some((e) => [...e.attributes].some((a) => /^on/i.test(a.name))) }));
  ok('hostile text in the preview is inert', evil.pwn === undefined && !evil.img && !evil.js && !evil.on, JSON.stringify(evil));
  await p.click('button:has-text("Apply text")'); await p.waitForFunction(() => !document.querySelector('.imp-body'));

  // reorder sprints, merge a ticket
  await p.click(`${sp2} > summary [aria-label="Move sprint up"]`);
  await p.waitForFunction(() => document.querySelector('.imp-sprint .imp-name')?.textContent === 'Images');
  ok('sprints reordered', (await names()).join() === 'Images,Fundamentals', (await names()).join());
  await p.click(`${sp1} [data-ticket="S1-run-a-container"] > details > summary [aria-label="Merge into the ticket above"]`);
  await p.waitForFunction(() => /2 tickets/.test(document.querySelector('.imp-head').innerText));
  ok('ticket merged into the one above', true);
  await p.click('button:has-text("Undo last edit")'); await p.waitForFunction(() => /3 tickets/.test(document.querySelector('.imp-head').innerText));
  ok('undo brings the merged ticket back', true);
  await p.click(`${sp1} [data-ticket="S1-run-a-container"] > details > summary [aria-label="Make this reading only (nothing to tick off)"]`);
  await p.waitForFunction(() => /\+1 reading only/.test(document.querySelector('.imp-head').innerText));
  ok('a ticket can be made reading only', true);
  await p.click('button:has-text("Undo last edit")');

  // changing the document starts over and says so
  await p.fill('.imp-text', MD + '\n'); await p.waitForSelector('.imp-warn[role=status]');
  ok('changing the text clears the edits with a notice', (await p.locator('.imp-warn[role=status]').innerText()).includes('cleared') && (await names()).join() === 'Basics,Images');

  // redo a few edits and create
  if (!(await p.locator(`${sp1}[open]`).count())) await p.click(`${sp1} > summary strong`);
  await p.waitForSelector(`${sp1} [data-ticket="S1-run-a-container"]`, { state: 'visible' });
  await p.click(`${sp1} > summary [aria-label="Rename"]`); await p.fill(`${sp1} .imp-rename`, 'Fundamentals'); await p.press(`${sp1} .imp-rename`, 'Enter');
  await p.click(`${sp2} > summary [aria-label="Move sprint up"]`);
  await p.click(`${sp1} [data-ticket="S1-run-a-container"] > details > summary [aria-label="Delete ticket"]`);
  await p.waitForFunction(() => /2 tickets/.test(document.querySelector('.imp-head').innerText));
  await p.fill('.imp-title', 'Docker edited'); await p.waitForSelector('.imp-sprint');
  ok('title typing keeps the edits', /3 edits/.test(await p.locator('.imp-bar').innerText()), await p.locator('.imp-bar').innerText());
  await p.click('button:has-text("Create tutorial")');
  await p.waitForSelector('#side .tut-switch strong:has-text("Docker edited")', { timeout: 20000 });
  await p.waitForFunction(() => document.querySelectorAll('#side details.sprint').length === 2, null, { timeout: 15000 });
  const side = await p.locator('#side details.sprint > summary').allInnerTexts();
  ok('saved tutorial has the edited sprint order and names', /Images/.test(side[0]) && /Fundamentals/.test(side[1]), side.join(' | '));
  const tickets = await p.evaluate(async () => (await (await fetch('/api/overview')).json()));
  ok('the deleted ticket is not there', !JSON.stringify(tickets).includes('Run a container'));
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', e.message.slice(0, 800)); process.exit(1); });
