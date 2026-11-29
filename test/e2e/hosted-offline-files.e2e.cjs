// Offline files (v0.42): attaching a file with no connection keeps it on the device, shows it, and uploads it (before the change that
// mentions it) when back online; pictures seen before stay visible offline.
const { chromium, ok, U, done } = require('./helpers.cjs');
const until = (p, fn, arg, ms = 30000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

(async () => {
  const b = await chromium.launch(); const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });
  ok('engine ready', await until(p, () => window.__ttEngine.status() === 'ready' && window.__ttEngine.source() === 'server'));
  const tok = JSON.parse(await p.evaluate(() => localStorage.getItem('tt.session'))).access_token;
  const server = async (m, u) => (await fetch(U + 'api' + u, { method: m, headers: { authorization: 'Bearer ' + tok } })).json();
  const filesOnServer = async () => { const o = await server('GET', '/overview'); const tid = o.sprints[0].items.find((x) => x.kind === 'ticket').id; return { tid, f: (await server('GET', `/tickets/${tid}/extras`)).f || [] }; };

  await p.goto(U + '#/board'); await p.waitForSelector('.bcard'); await p.locator('.bcard').first().click(); await p.waitForSelector('aside.drawer', { timeout: 8000 });
  await p.waitForTimeout(1500);

  // ---- offline attach
  await ctx.setOffline(true);
  await p.setInputFiles('aside.drawer input[type=file]', { name: 'offline.png', mimeType: 'image/png', buffer: png });
  ok('the file shows up at once', await until(p, () => !!document.querySelector('aside.drawer .file img'), null, 8000));
  ok('and is a real picture (from this device)', await until(p, () => { const i = document.querySelector('aside.drawer .file img'); return i && i.complete && i.naturalWidth > 0; }, null, 8000));
  const list = await p.evaluate(() => window.__ttEngine.pendingList());
  ok('the file and the change that mentions it are waiting, file first', list.length >= 2 && !!list[0].file && !list[1].file, JSON.stringify(list.map((x) => x.file || x.path)));
  await p.setInputFiles('aside.drawer input[type=file]', { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('hello offline') });
  await p.waitForTimeout(800);
  ok('a text file queues too', (await p.evaluate(() => window.__ttEngine.pendingList().filter((x) => x.file).length)) === 2);

  // ---- the waiting file survives a reload (offline) and is still shown
  await p.reload(); await p.waitForSelector('.hero2', { timeout: 20000 }).catch(() => {});
  ok('still waiting after a reload', await until(p, () => window.__ttEngine.pending() >= 3, null, 10000));
  await p.goto(U + '#/board'); await p.waitForSelector('.bcard', { timeout: 15000 }); await p.locator('.bcard').first().click(); await p.waitForSelector('aside.drawer img', { timeout: 10000 });
  ok('picture still shown after the reload, offline', await until(p, () => { const i = document.querySelector('aside.drawer .file img'); return i && i.complete && i.naturalWidth > 0; }, null, 8000));

  // ---- back online: files first, then the details
  await ctx.setOffline(false);
  ok('everything uploaded', await until(p, () => window.__ttEngine.pending() === 0, null, 30000));
  ok('nothing failed', (await p.evaluate(() => window.__ttEngine.failedCount())) === 0);
  const { f } = await filesOnServer();
  ok('server lists both files', f.length === 2 && f.some((x) => x.n === 'offline.png') && f.some((x) => x.n === 'note.txt'), JSON.stringify(f.map((x) => x.n)));
  // the bytes really are in storage: open one through the normal signed-link path
  await p.goto(U + '#/board'); await p.waitForSelector('.bcard'); await p.locator('.bcard').first().click(); await p.waitForSelector('aside.drawer img', { timeout: 10000 });
  ok('picture loads from storage', await until(p, () => { const i = document.querySelector('aside.drawer .file img'); return i && i.complete && i.naturalWidth > 0 && !i.src.startsWith('blob:'); }, null, 10000), await p.evaluate(() => document.querySelector('aside.drawer .file img')?.src));
  await p.waitForTimeout(1200); // the picture is remembered on this device

  // ---- a picture seen before stays visible offline (even after a reload)
  await ctx.setOffline(true);
  await p.reload(); await p.waitForSelector('.hero2', { timeout: 20000 }).catch(() => {});
  await p.goto(U + '#/board'); await p.waitForSelector('.bcard', { timeout: 15000 }); await p.locator('.bcard').first().click(); await p.waitForSelector('aside.drawer img', { timeout: 10000 });
  ok('remembered picture shows offline', await until(p, () => { const i = document.querySelector('aside.drawer .file img'); return i && i.complete && i.naturalWidth > 0; }, null, 10000));
  await ctx.setOffline(false);
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', String(e.stack || e).slice(0, 900)); process.exit(1); });
