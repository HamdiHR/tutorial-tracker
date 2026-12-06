import test from 'node:test';
import assert from 'node:assert/strict';
import { mergePacks } from '../hosted/pack-merge.js';
import { importMarkdown } from '../hosted/import-md.js';
import { validatePack } from '../hosted/pack.js';

const file = (n, t) => `# Sprint ${n} - ${t}\n\nGoal.\n\n## ${n}.1 First\n\n### Read\n\nText ${n}.\n\n### Verify\n\nCheck ${n}.\n\n## ${n}.2 Second\n\n### Do it\n\nMore ${n}.\n`;
const items = (list) => list.map(([name, text]) => ({ name, pack: importMarkdown(text).pack }));

test('each file becomes its own sprint, ids renumbered, order kept, pack valid', () => {
  const { pack, files } = mergePacks(items([['00-setup.md', file(0, 'Setup')], ['01-html.md', file(1, 'HTML')], ['02-css.md', file(2, 'CSS')]]), { title: 'My course' });
  assert.ok(validatePack(pack).ok, JSON.stringify(validatePack(pack).errors));
  assert.deepEqual(pack.sprints.map((s) => [s.id, s.title]), [['1', 'Sprint 0 - Setup'], ['2', 'Sprint 1 - HTML'], ['3', 'Sprint 2 - CSS']]);
  assert.equal(pack.title, 'My course');
  assert.ok(pack.tickets.every((t) => t.id.startsWith('S' + t.sprint + '-')));
  assert.equal(new Set(pack.tickets.map((t) => t.id)).size, pack.tickets.length);
  assert.deepEqual(files.map((f) => [f.name, f.sprints, f.tickets > 0, f.steps > 0]), [['00-setup.md', ['1'], true, true], ['01-html.md', ['2'], true, true], ['02-css.md', ['3'], true, true]]);
  const ords = pack.tickets.filter((t) => t.sprint === '2').map((t) => t.ord);
  assert.deepEqual(ords, ords.map((_, i) => i));
});

test('same ticket names in two files do not collide; text is untouched', () => {
  const a = file(1, 'A'), b = file(1, 'B');
  const { pack } = mergePacks(items([['a.md', a], ['b.md', b]]));
  assert.ok(validatePack(pack).ok);
  assert.equal(new Set(pack.tickets.map((t) => t.id)).size, pack.tickets.length);
  assert.ok(pack.tickets.flatMap((t) => t.steps).some((s) => s.body.includes('Text 1.')));
});

test('a file without a title gets its file name as sprint name; needs-first links follow the new ids; input is not changed', () => {
  const p1 = importMarkdown('# T\n\n## One\n\n### a\n\nx\n\n## Two\n\n### b\n\ny\n').pack;
  p1.sprints[0].title = 'Start'; // what the importer calls a sprint it had no heading for
  p1.tickets.find((t) => t.title === 'Two').dependsOn = [p1.tickets.find((t) => t.title === 'One').id, 'S9-missing'];
  const before = JSON.stringify(p1);
  const { pack } = mergePacks([{ name: 'folder/03-get_started.md', pack: p1 }, { name: 'x.md', pack: importMarkdown(file(5, 'Z')).pack }]);
  assert.equal(JSON.stringify(p1), before);
  assert.equal(pack.sprints[0].title, '03 get started');
  const two = pack.tickets.find((t) => t.title === 'Two');
  assert.deepEqual(two.dependsOn, [pack.tickets.find((t) => t.title === 'One').id]);
  assert.ok(validatePack(pack).ok, JSON.stringify(validatePack(pack).errors));
});

test('empty list gives an empty pack (the caller shows "add files")', () => {
  const { pack, files } = mergePacks([]);
  assert.deepEqual([pack.sprints.length, pack.tickets.length, files.length], [0, 0, 0]);
  assert.equal(pack.title, 'Imported tutorial');
});
