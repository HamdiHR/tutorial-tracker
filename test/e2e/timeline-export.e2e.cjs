const fs = require('node:fs');
const { chromium, ok, U, done } = require('./helpers.cjs');
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport: { width: 1300, height: 900 }, acceptDownloads: true })).newPage(); p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(U + '#/timeline'); await p.waitForSelector('.tl-stats');
  const [s] = await Promise.all([p.waitForEvent('download'), p.click('button:text-is("SVG")')]);
  const svg = fs.readFileSync(await s.path(), 'utf8'); fs.writeFileSync(process.env.TL_SVG_OUT || '/dev/null', svg);
  ok('svg has bars and sprint headings', svg.startsWith('<svg') && (svg.match(/<rect /g) || []).length > 10 && /Sprint /.test(svg), (svg.match(/<rect /g) || []).length + ' rects');
  const [n] = await Promise.all([p.waitForEvent('download'), p.click('text=PNG')]);
  const png = fs.readFileSync(await n.path());
  ok('png is a real image', png.slice(1, 4).toString() === 'PNG' && png.length > 5000, png.length + ' bytes');
  await p.click('text=PDF'); await p.waitForSelector('iframe', { state: 'attached', timeout: 3000 }).then(() => ok('print frame is created with the drawing', true), () => ok('print frame is created with the drawing', false));
  done(errs); await b.close();
})().catch((e) => { console.log('FAIL', String(e.stack || e).slice(0, 700)); process.exit(1); });
