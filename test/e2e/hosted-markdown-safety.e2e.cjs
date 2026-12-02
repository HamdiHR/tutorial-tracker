// A tutorial can come from anywhere. Steps whose text is hostile markdown must show as harmless text/links, run nothing, and leave no event handlers in the page.
const { execFileSync } = require('node:child_process');
const { chromium, ok, U, done } = require('./helpers.cjs');
const psql = (sql, vars = {}) => execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'tt_test', ...Object.entries(vars).flatMap(([k, v]) => ['-v', `${k}=${v}`])], { input: sql, stdio: ['pipe', 'pipe', 'pipe'] });
const T3 = '00000000-0000-4000-8000-0000000000e3';
const bodies = [
  '<code> <img/src=x onerror="window.__pwned=1"> </code>',
  '<kbd> <svg/onload="window.__pwned=2"> </kbd><script>window.__pwned=3</script>',
  '[click](javascript:window.__pwned=4) and [x](//evil.example/x) and <javascript:window.__pwned=5>',
  '![x](javascript:window.__pwned=6) ![y](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9d2luZG93Ll9fcHduZWQ9Nz4=) <img src="https://evil.example/t.png" onerror="window.__pwned=8">',
  '<details open ontoggle="window.__pwned=9"><summary onclick="window.__pwned=10">s</summary>x</details> <b onmouseover="window.__pwned=11">bold</b>',
  '<iframe src="javascript:window.__pwned=12"></iframe><object data="x"></object><form action="https://evil.example"><button>go</button></form><style>body{display:none}</style>',
  '```html\n<script>window.__pwned=13</script>\n```\n\nSafe: **bold**, `code`, [good link](https://example.com).',
  '*_~'.repeat(20000),
];
const pack = { schema: 1, title: 'Hostile tutorial', description: 'hostile text', sprints: [{ id: 'S1', title: 'First', ord: 1 }],
  tickets: [{ id: 'S1-T01', sprint: 'S1', ord: 0, kind: 'ticket', title: '<img src=x onerror="window.__pwned=14"> Title', headingRaw: 'S1-T01 Title',
    steps: bodies.map((body, i) => ({ key: 's' + i, ord: i, kind: 'step', title: `Step ${i} <script>window.__pwned=15</script>`, body })) }] };
(async () => {
  const b = await chromium.launch(); const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(String(e))); p.on('dialog', (d) => { errs.push('dialog ' + d.message()); d.dismiss(); });
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });
  const uid = JSON.parse(await p.evaluate(() => localStorage.getItem('tt.session'))).access_token.split('.')[1];
  psql(`DELETE FROM tt_enrollments WHERE tutorial_id='${T3}'; DELETE FROM tt_tutorial_versions WHERE tutorial_id='${T3}'; DELETE FROM tt_tutorials WHERE id='${T3}';
        INSERT INTO tt_tutorials (id, owner_id, slug, title, description, latest_version) VALUES ('${T3}','${uid}','hostile','Hostile tutorial','x',1);
        INSERT INTO tt_tutorial_versions (tutorial_id, version, pack, content_hash) VALUES ('${T3}',1,:'p'::jsonb,'h3');
        INSERT INTO tt_enrollments (user_id, tutorial_id) VALUES ('${uid}','${T3}');`, { p: JSON.stringify(pack) });
  await p.reload(); await p.waitForSelector('.tut-switch', { timeout: 15000 });
  await p.goto(U + '#/open/hostile'); await p.waitForSelector('#side .tut-switch strong:has-text("Hostile tutorial")', { timeout: 15000 });
  await p.goto(U + '#/t/S1-T01'); await p.waitForSelector('.markdown', { timeout: 15000 }); await p.waitForTimeout(1500);
  const probe = () => p.evaluate(() => ({
    pwned: window.__pwned || 0,
    handlers: [...document.querySelectorAll('*')].filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).map((e) => e.tagName),
    bad: [...document.querySelectorAll('.markdown script, .markdown iframe, .markdown object, .markdown form, .markdown style, .markdown svg, .markdown embed')].length,
    badLinks: [...document.querySelectorAll('.markdown a')].map((a) => a.getAttribute('href')).filter((h) => !/^(https?:\/\/|mailto:|#|\/(?![\/\\])|\.)/i.test(h)),
    badImgs: [...document.querySelectorAll('.markdown img')].map((i) => i.getAttribute('src')).filter((s) => !/^https:\/\//.test(s)),
    text: document.querySelector('.markdown')?.innerText || '', good: !!document.querySelector('.markdown a[href="https://example.com"]') && !!document.querySelector('.markdown strong'),
    hidden: getComputedStyle(document.body).display === 'none',
  }));
  const r = { pwned: 0, handlers: [], bad: 0, badLinks: [], badImgs: [], text: '', good: false, hidden: false };
  const n = await p.locator('.rail .pill').count();
  for (let i = 0; i < n; i++) {
    await p.locator('.rail .pill').nth(i).click(); await p.waitForTimeout(400);
    const x = await probe();
    r.pwned += x.pwned; r.handlers.push(...x.handlers); r.bad += x.bad; r.badLinks.push(...x.badLinks); r.badImgs.push(...x.badImgs); r.text += '\n' + x.text; r.good ||= x.good; r.hidden ||= x.hidden;
  }
  ok('all 8 hostile steps were visited', n === bodies.length, String(n));
  ok('nothing ran (no __pwned, no dialog, no page error)', r.pwned === 0 && errs.length === 0, JSON.stringify([r.pwned, errs]));
  ok('no event-handler attributes anywhere in the page', r.handlers.length === 0, r.handlers.join());
  ok('no script/iframe/object/form/style/svg inside rendered markdown', r.bad === 0);
  ok('every link and image URL is allowed', r.badLinks.length === 0 && r.badImgs.length === 0, JSON.stringify([r.badLinks, r.badImgs]));
  ok('hostile text is shown as text, not hidden', r.text.includes('window.__pwned=1') && r.text.includes('good link'));
  ok('the harmless parts of the same step still render (link and bold)', r.good);
  ok('the page did not hide itself (style tag neutralised)', !r.hidden);
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', e.message.slice(0, 500)); process.exit(1); });
