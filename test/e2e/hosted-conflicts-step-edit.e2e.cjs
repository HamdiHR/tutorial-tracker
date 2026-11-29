// Step title/body edits made on two devices: the body keeps the older text as a Conflict copy, the title simply takes the newest.
const { chromium, ok, U, done } = require('./helpers.cjs');
const until = (p, fn, arg, ms = 30000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const b = await chromium.launch(); const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });
  const tok = JSON.parse(await p.evaluate(() => localStorage.getItem('tt.session'))).access_token;
  const server = async (m, u, body) => (await fetch(U + 'api' + u, { method: m, headers: { authorization: 'Bearer ' + tok, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })).json();
  const tid = (await server('GET', '/overview')).sprints[0].items.find((x) => x.kind === 'ticket').id;
  const [s1, s2, s3] = (await server('GET', '/tickets/' + tid)).steps.filter((s) => s.kind === 'step');
  const get = async (s) => (await server('GET', '/tickets/' + tid)).steps.find((x) => x.id === s.id);
  const edit = (s, title, body) => server('PUT', `/steps/${s.id}`, { title, body });
  const offlineEdit = (s, title, body) => p.evaluate(([id, t, bd]) => window.__ttEngine.enqueue(crypto.randomUUID(), 'PUT', `/api/steps/${id}`, { title: t, body: bd }), [s.id, title, body]);
  const ready = () => until(p, () => window.__ttEngine.status() === 'ready' && window.__ttEngine.source() === 'server', null, 20000);

  await edit(s1, 'T1 start', 'body1 start'); await edit(s2, 'T2 start', 'body2 start'); await edit(s3, 'T3 start', 'body3 start');
  await p.evaluate(() => window.__ttEngine.invalidate()); ok('device has the starting texts', await ready());
  await ctx.setOffline(true);
  await offlineEdit(s1, 'T1 offline', 'body1 offline'); await sleep(1200);
  await edit(s1, 'T1 server', 'body1 server');           // other device, later
  await edit(s2, 'T2 server', 'body2 server'); await sleep(1200);
  await offlineEdit(s2, 'T2 offline', 'body2 offline');  // this device, later
  await offlineEdit(s3, 'T3 a', 'body3 a'); await offlineEdit(s3, 'T3 b', 'body3 b'); // no other device
  await ctx.setOffline(false);
  ok('everything uploaded', await until(p, () => window.__ttEngine.pending() === 0, null, 30000));
  const [a, c, d] = [await get(s1), await get(s2), await get(s3)];
  ok('case 1: newer title (other device) wins', a.title === 'T1 server', a.title);
  ok('case 1: body is the newer text with the offline text kept as a Conflict copy', a.body.startsWith('body1 server') && /Conflict copy/.test(a.body) && a.body.includes('body1 offline'), JSON.stringify(a.body));
  ok('case 2: newer title (this device) wins', c.title === 'T2 offline', c.title);
  ok('case 2: body is this device\'s text with the older one kept', c.body.startsWith('body2 offline') && /Conflict copy/.test(c.body) && c.body.includes('body2 server'), JSON.stringify(c.body));
  ok('case 3: no conflict, last edit wins, nothing appended', d.title === 'T3 b' && d.body === 'body3 b', JSON.stringify([d.title, d.body]));
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', String(e.stack || e).slice(0, 900)); process.exit(1); });
