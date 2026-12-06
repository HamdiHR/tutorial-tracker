// AI import in the browser, against a pretend AI provider: estimate first, progress, result goes through the normal review and
// creates a tutorial; a rate limit pauses the job and "Resume" continues; without a key the panel sends you to Settings.
const { chromium, ok, U, done } = require('./helpers.cjs');
const KEY = 'AIzaSy-TEST-IMPORT-KEY-0987654321';
const until = (p, fn, arg, ms = 30000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
const DOC = ['Welcome to my notes.', '', 'MODULE: Web basics', 'Why the web works.', ''];
for (let i = 1; i <= 6; i++) DOC.push(`Lesson: Lesson number ${i}`, 'Do the thing number ' + i + '. '.repeat(1) + 'x'.repeat(300), `Check it with command ${i}.`, '');
const TEXT = DOC.join('\n');
(async () => {
  const b = await chromium.launch(); const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U); await p.waitForSelector('.auth-card'); await p.click('text=Create account');
  await p.fill('input[name=email]', 'owner@x.com'); await p.fill('input[name=password]', 'password123'); await p.fill('input[name=again]', 'password123'); await p.click('button[type=submit]');
  await p.waitForSelector('.ob-choice'); await p.click('.ob-choice >> nth=0'); await p.waitForSelector('.hero2', { timeout: 15000 });

  // a pretend Gemini: marks MODULE / Lesson lines; can be told to answer 429 first
  let limited = 0, asked = 0; const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-expose-headers': 'retry-after' };
  await p.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const r = route.request();
    if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (!r.url().includes(':generateContent')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] }) });
    const prompt = JSON.parse(r.postData()).contents[0].parts[0].text;
    if (/"ok":true/.test(prompt)) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }) });
    if (limited > 0) { limited--; return route.fulfill({ status: 429, headers: { ...cors, 'retry-after': '1', 'content-type': 'application/json' }, body: JSON.stringify({ error: { message: 'quota' } }) }); }
    asked++;
    const rows = [...prompt.matchAll(/^(\d+)\| (.*)$/gm)].map((m) => ({ n: Number(m[1]), t: m[2] }));
    const marks = rows.filter((x) => /^(MODULE|Lesson)/.test(x.t));
    const last = rows[rows.length - 1].n;
    const blocks = marks.map((m, i) => ({ start: m.n, end: (marks[i + 1]?.n ?? last + 1) - 1, role: m.t.startsWith('MODULE') ? 'sprint' : 'ticket', title: m.t.replace(/^\w+: /, '') }));
    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ title: 'My web notes', blocks }) }] }, finishReason: 'STOP' }] }) });
  });

  // 1 no key yet: the panel points to Settings
  await p.goto(U + '#/import'); await p.waitForSelector('.imp-text', { state: 'attached' }); await p.evaluate(() => { document.querySelector('.imp-adv').open = true; });
  await p.fill('.imp-text', TEXT);
  await p.click('text=Structure this with AI');
  ok('without a key it says so and links to Settings', await until(p, () => /Add your AI key first/.test(document.body.innerText)));

  // 2 save a key (this tab only), come back
  await p.goto(U + '#/settings'); await p.waitForSelector('[aria-label="AI provider"]');
  await p.selectOption('[aria-label="AI provider"]', 'gemini'); await p.selectOption('[aria-label="Where to keep the key"]', 'session');
  await p.fill('[aria-label="AI key"]', KEY); await p.click('text=Test my key');
  ok('key works', await until(p, () => /The key works/.test(document.body.innerText)));
  await p.click('button:has-text("Save")'); await until(p, () => /Saved/.test(document.body.innerText));
  await p.evaluate(() => { location.hash = '#/import'; }); await p.waitForSelector('.imp-text', { state: 'attached' }); await p.evaluate(() => { document.querySelector('.imp-adv').open = true; });
  await p.fill('.imp-text', TEXT);
  const auto = await p.locator('.imp-conf').innerText();
  ok('automatic import has little structure (no headings)', /guess|Check/.test(auto), auto);

  // 3 estimate first, then run; a rate limit pauses it
  await p.click('text=Structure this with AI');
  ok('shows the number of requests before starting', await until(p, () => /1 request/.test(document.querySelector('.imp-ai')?.innerText || '')));
  limited = 99;
  await p.click('.imp-ai button:has-text("Start")');
  ok('a rate limit that does not clear pauses with Resume (progress kept)', await until(p, () => /Paused after 0 of 1 parts/.test(document.body.innerText) && !!document.querySelector('.imp-ai button.primary'), null, 40000));
  limited = 0;
  await p.click('.imp-ai button:has-text("Resume")');
  await p.click('.imp-ai button:has-text("Start")');
  ok('after Resume it finishes', await until(p, () => /Done in 1 request/.test(document.body.innerText), null, 20000));
  ok('request count: one real answer', asked === 1);
  ok('label says AI structured it', /Structured by the AI/.test(await p.locator('.imp-conf').innerText()));
  ok('coverage line shown', /of your text is in the result/.test(await p.locator('.imp-ai').innerText()) && /100% of your text/.test(await p.locator('.imp-ai').innerText()));
  ok('tree has the module and its lessons', (await p.locator('.imp-sprint').count()) === 1 && /1 sprint · 6 tickets/.test(await p.locator('.imp-head').innerText()), await p.locator('.imp-head').innerText());

  // 4 the usual review editor works on it, then create
  await p.fill('.imp-title', 'AI web notes');
  await p.click('text=Create tutorial');
  ok('tutorial created and opened', await p.waitForSelector('#side .tut-switch strong:has-text("AI web notes")', { timeout: 20000 }).then(() => true, () => false));

  // 5 editing the text drops the AI result and goes back to automatic
  await p.goto(U + '#/import'); await p.waitForSelector('.imp-text', { state: 'attached' }); await p.evaluate(() => { document.querySelector('.imp-adv').open = true; }); await p.fill('.imp-text', TEXT);
  await p.click('text=Structure this with AI'); await p.click('.imp-ai button:has-text("Start")');
  ok('second run', await until(p, () => /Done in 1 request/.test(document.body.innerText), null, 20000));
  await p.fill('.imp-text', TEXT + '\nmore');
  ok('changing the text goes back to automatic', await until(p, () => !/Structured by the AI/.test(document.querySelector('.imp-conf')?.innerText || '')));
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', e.message.slice(0, 600)); process.exit(1); });
