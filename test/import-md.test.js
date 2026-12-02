import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { importMarkdown, scanHeadings, detectStructure, lineCoverage, slug, cleanTitle } from '../hosted/import-md.js';
import { validatePack, PACK_LIMITS } from '../hosted/pack.js';

const imp = (md, o) => importMarkdown(md, o);
const titles = (p) => p.tickets.map((t) => t.title);

test('three heading levels: sprint > ticket > step, deeper headings stay in the step', () => {
  const { pack, report } = imp('# T\n\n## Part A\n\n### Lesson 1\n\n#### Do it\n\nrun\n\n##### detail\n\nmore\n\n#### ✅ Verify it\n\ncheck\n\n### Lesson 2\n\nbody\n\n## Part B\n\n### Lesson 3\n\nx');
  assert.equal(pack.title, 'T');
  assert.deepEqual(pack.sprints.map((s) => s.title), ['Part A', 'Part B']);
  assert.deepEqual(titles(pack), ['Lesson 1', 'Lesson 2', 'Lesson 3']);
  const l1 = pack.tickets[0];
  assert.deepEqual(l1.steps.map((s) => [s.key, s.kind]), [['do-it', 'step'], ['verify', 'verify']]);
  assert.match(l1.steps[0].body, /##### detail\n\nmore/);
  assert.equal(l1.id, 'S1-lesson-1');
  assert.equal(pack.tickets[2].id, 'S2-lesson-3');
  assert.ok(report.ok, report.errors.join());
  assert.deepEqual([report.counts.sprints, report.counts.tickets, report.counts.steps], [2, 3, 4]);
});

test('two levels: ticket > step, one sprint named after the document', () => {
  const { pack, report } = imp('# Guide\n\n## Install\n\nintro\n\n### Download\n\na\n\n### Check\n\nb\n\n## Use\n\nc');
  assert.equal(pack.sprints.length, 1); assert.equal(pack.sprints[0].title, 'Guide');
  assert.deepEqual(titles(pack), ['Install', 'Use']);
  assert.deepEqual(pack.tickets[0].steps.map((s) => s.key), ['intro', 'download', 'check']);
  assert.equal(pack.tickets[1].steps.length, 1);
  assert.equal(pack.tickets[1].steps[0].kind, 'step');
  assert.ok(report.ok);
});

test('one level and no headings still import', () => {
  const one = imp('## A\n\nx\n\n## B\n\ny');
  assert.deepEqual(titles(one.pack), ['A', 'B']); assert.ok(one.report.ok);
  const none = imp('just some text\n\nand more');
  assert.equal(none.pack.tickets.length, 1); assert.equal(none.pack.tickets[0].steps[0].body, 'just some text\n\nand more');
  assert.ok(none.report.warnings.some((w) => w.code === 'no-headings')); assert.ok(none.report.confidence < 0.5); assert.ok(none.report.ok);
  const empty = imp('');
  assert.ok(empty.report.ok, empty.report.errors.join()); assert.ok(empty.report.warnings.some((w) => w.code === 'empty-ticket'));
});

test('headings inside code fences are not structure (fence-length aware)', () => {
  const md = '## Real\n\n```markdown\n## not a heading\n### nor this\n```\n\n````md\n```\n## still code\n```\n````\n\n## Second\n\nok';
  const { pack } = imp(md);
  assert.deepEqual(titles(pack), ['Real', 'Second']);
  assert.match(pack.tickets[0].steps[0].body, /## not a heading/); assert.match(pack.tickets[0].steps[0].body, /## still code/);
  assert.equal(scanHeadings(md.split('\n')).length, 2);
});

test('text before the first heading and between a sprint heading and its first ticket becomes a reading-only Overview', () => {
  const { pack, report } = imp('# T\n\nWelcome!\n\n## Part\n\nPart intro\n\n### Lesson\n\nx\n\n#### s\n\ny');
  assert.deepEqual(pack.tickets.map((t) => [t.title, t.kind]), [['Introduction', 'ref'], ['Overview', 'ref'], ['Lesson', 'ticket']]);
  assert.deepEqual(pack.tickets.map((t) => t.ord), [0, 1, 2]);
  assert.equal(pack.tickets[0].steps[0].kind, 'ref');
  assert.ok(report.warnings.some((w) => w.code === 'preface'));
  assert.equal(report.counts.refs, 2);
});

test('ids and keys are unique slugs; duplicate titles are numbered; titles without Latin letters still work', () => {
  const { pack, report } = imp('## Setup\n\n### Run\n\na\n\n### Run\n\nb\n\n## Setup\n\n## 設定\n\nx\n\n## مرحبا\n\ny');
  assert.deepEqual(pack.tickets.map((t) => t.id), ['S1-setup', 'S1-setup-2', 'S1-section', 'S1-section-2']);
  assert.deepEqual(pack.tickets[0].steps.map((s) => s.key), ['run', 'run-2']);
  assert.ok(report.warnings.some((w) => w.code === 'duplicate-title'));
  assert.ok(report.ok, report.errors.join());
  assert.equal(slug('Install Node 18 (LTS)!'), 'install-node-18-lts'); assert.equal(slug('Café Crème'), 'cafe-creme'); assert.equal(slug('設定'), '');
});

test('titles are cleaned: links, emphasis, code marks, html, control characters, closing hashes, length', () => {
  assert.equal(cleanTitle('**Bold** [link](https://x.example) `code` <b>x</b>'), 'Bold link code x');
  assert.equal(cleanTitle('a\u0000b\u0007c'), 'a b c');
  assert.equal(cleanTitle(''), 'Untitled'); assert.equal(cleanTitle('x'.repeat(500)).length, PACK_LIMITS.title);
  assert.equal(imp('## Title ##\n\nx').pack.tickets[0].title, 'Title');
});

test('CRLF, byte-order mark and tabs: the same pack as plain LF text', () => {
  const lf = '# T\n\n## A\n\n### s\n\nx\ty\n';
  const a = imp(lf).pack, b = imp('﻿' + lf.replace(/\n/g, '\r\n')).pack;
  assert.deepEqual(a, b);
});

test('structure override and a bad override', () => {
  const md = '# T\n\n## A\n\n### a1\n\nx\n\n## B\n\n### b1\n\ny';
  const auto = imp(md);
  assert.deepEqual(auto.report.structure.auto, { sprint: 0, ticket: 2, step: 3 });
  const forced = imp(md, { structure: { sprint: 2, ticket: 3, step: 0 } });
  assert.deepEqual(forced.pack.sprints.map((s) => s.title), ['A', 'B']); assert.deepEqual(titles(forced.pack), ['a1', 'b1']);
  const bad = imp(md, { structure: { sprint: 3, ticket: 2, step: 0 } });
  assert.ok(bad.report.warnings.some((w) => w.code === 'bad-structure')); assert.ok(bad.report.ok);
  assert.deepEqual(imp(md, { title: 'Mine' }).pack.title, 'Mine');
});

test('warnings: skipped levels, underlined headings, unclosed fence, long step', () => {
  assert.ok(imp('## A\n\n#### B\n\nx').report.warnings.some((w) => w.code === 'headings-skipped'));
  assert.ok(imp('Title\n=====\n\ntext\n\n## A\n\nx').report.warnings.some((w) => w.code === 'setext'));
  assert.ok(imp('## A\n\n```js\nnever closed\n\n## B\n\nx').report.warnings.some((w) => w.code === 'open-fence'));
  assert.ok(imp('## A\n\n' + 'word '.repeat(5000)).report.warnings.some((w) => w.code === 'long-step'));
});

test('nothing is lost: every source line lands in a title or a step body (all samples and the real tutorial files)', () => {
  const samples = [
    '# T\n\nintro\n\n## A\n\nx\n\n### s1\n\ny\n\n- list\n  - nested\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n> quote\n\n---\n\n## B\n\nz',
    '## A\n\n```\ncode\n## fake\n```\n\ntext after',
    'no headings\n\nat all\n\n---\n\nreally',
    '# One\n# Two\n# Three\n\ntext',
    '# T\n\n## A\n\n### B\n\n#### C\n\n##### D\n\n###### E\n\ndeep',
    '## A\n\n## B\n\n## C\n\n',
  ];
  for (const dir of ['content']) for (const f of readdirSync(dir).filter((x) => x.endsWith('.md'))) samples.push(readFileSync(`${dir}/${f}`, 'utf8'));
  for (const md of samples) {
    const { pack, report } = imp(md);
    assert.deepEqual(lineCoverage(md, pack, null).filter((l) => !/^#\s/.test(l)), [], 'lines lost');
    assert.ok(report.ok, report.errors.join() + JSON.stringify(report.warnings));
    assert.ok(validatePack(pack).ok);
  }
});

test('the real tutorial files import with sensible structure', () => {
  const md = readFileSync('content/sprint-01-tutorial.md', 'utf8');
  const { pack, report } = imp(md);
  assert.ok(report.ok); assert.ok(pack.tickets.length > 5 && report.counts.steps > 20, JSON.stringify(report.counts));
});

test('limits: too many steps is reported, not thrown', () => {
  const big = Array.from({ length: PACK_LIMITS.steps + 5 }, (_, i) => `## T${i}\n\nx`).join('\n\n');
  const { report } = imp(big);
  assert.equal(report.ok, false); assert.ok(report.errors.some((e) => /steps/.test(e) || /tickets/.test(e)));
});

test('hostile text stays data and the pack is valid', () => {
  const md = '# <script>alert(1)</script>\n\n## <img src=x onerror=alert(1)>\n\n[x](javascript:alert(1))\n\n### `</script>`\n\n<svg onload=alert(1)>';
  const { pack, report } = imp(md);
  assert.ok(report.ok, report.errors.join());
  for (const t of [...pack.tickets, ...pack.sprints]) assert.ok(!/[<>]/.test(t.title), 'markup in a title: ' + t.title);
  assert.ok(!/[<>]/.test(pack.title));
  assert.match(pack.tickets[0].steps.map((s) => s.body).join('\n'), /javascript:alert/); // kept as text; the renderer neutralises it
});

test('detectStructure', () => {
  const h = (levels) => levels.map((level, i) => ({ i, level, text: 'x' }));
  assert.deepEqual(detectStructure(h([1, 2, 3, 2])), { sprint: 0, ticket: 2, step: 3, titleLine: 0 });
  assert.deepEqual(detectStructure(h([1, 1, 2])), { sprint: 0, ticket: 1, step: 2, titleLine: -1 });
  assert.deepEqual(detectStructure(h([2, 3, 4])), { sprint: 2, ticket: 3, step: 4, titleLine: -1 });
  assert.deepEqual(detectStructure(h([2])), { sprint: 0, ticket: 2, step: 0, titleLine: -1 });
  assert.deepEqual(detectStructure([]), { sprint: 0, ticket: 0, step: 0, titleLine: -1 });
});
