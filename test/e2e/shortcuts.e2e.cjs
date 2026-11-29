const { chromium, ok, U, done } = require('./helpers.cjs');
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport: { width: 1300, height: 900 } })).newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U + '#/board'); await p.waitForSelector('.bcard');
  await p.keyboard.press('j'); const a = await p.evaluate(() => document.activeElement?.closest('.bcard')?.dataset.tid);
  await p.keyboard.press('j'); const c = await p.evaluate(() => document.activeElement?.closest('.bcard')?.dataset.tid);
  ok('j moves to the next card', !!a && !!c && a !== c, a + ' ' + c);
  await p.keyboard.press('k'); ok('k goes back', (await p.evaluate(() => document.activeElement?.closest('.bcard')?.dataset.tid)) === a);
  await p.keyboard.press('Enter'); ok('Enter opens the task', await p.waitForSelector('aside.drawer', { timeout: 6000 }).then(() => true, () => false));
  await p.keyboard.press('Escape'); await p.waitForSelector('aside.drawer', { state: 'detached' });
  await p.keyboard.press('?'); ok('? shows the list', await p.waitForSelector('text=Keyboard shortcuts', { timeout: 4000 }).then(() => true, () => false));
  await p.keyboard.press('Escape');
  await p.keyboard.press('/'); ok('/ opens search', await p.waitForSelector('input[type=search], .search input, #search-input, .modal input', { timeout: 4000 }).then(() => true, () => false));
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', String(e.stack || e).slice(0, 700)); process.exit(1); });
