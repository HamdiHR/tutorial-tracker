import test from 'node:test';
import assert from 'node:assert/strict';
import { matchPacks } from '../hosted/pack-diff.js';
import { importMarkdown } from '../hosted/import-md.js';
import { mergePacks } from '../hosted/pack-merge.js';
import { validatePack } from '../hosted/pack.js';
import { EXAMPLE_FILES, EXAMPLE_FILES_V2 } from '../web/src/example.js';

const build = (files, title = 'Web basics') => mergePacks(files.map((f) => ({ name: f.name, pack: importMarkdown(f.text).pack })), { title }).pack;
const idsOf = (p) => p.tickets.map((t) => t.id);

test('an unchanged re-import matches everything and reports no change', () => {
  const v1 = build(EXAMPLE_FILES), again = build(EXAMPLE_FILES);
  const { pack, diff } = matchPacks(v1, again);
  assert.equal(diff.same, true);
  assert.deepEqual(idsOf(pack), idsOf(v1));
  assert.ok(validatePack(pack).ok);
});

test('version 2 of the example: renamed ticket keeps its id and step keys, new things get new ids, removed things are reported', () => {
  const v1 = build(EXAMPLE_FILES), v2 = build(EXAMPLE_FILES_V2);
  const { pack, diff } = matchPacks(v1, v2);
  assert.ok(validatePack(pack).ok, JSON.stringify(validatePack(pack).errors));
  const oldWeb = v1.tickets.find((t) => t.title === '1.1 Browser and HTTP');
  const newWeb = pack.tickets.find((t) => t.title === '1.1 How the web works');
  assert.equal(newWeb.id, oldWeb.id, 'renamed ticket keeps the old id');
  assert.deepEqual(newWeb.steps.map((s) => s.key), oldWeb.steps.map((s) => s.key), 'step keys follow');
  assert.deepEqual(diff.tickets.renamed.map((r) => r.id), [oldWeb.id]);
  assert.equal(diff.sprints.added.length, 1); assert.match(diff.sprints.added[0], /Projects/);
  assert.deepEqual(diff.tickets.removed.map((t) => t.title), ['3.2 Events']);
  assert.ok(diff.steps.added >= 4 && diff.steps.changed >= 1 && diff.steps.removed >= 2, JSON.stringify(diff.steps));
  assert.equal(diff.same, false);
  const css = diff.tickets.changed.find((c) => /box model/i.test(c.title)); assert.ok(css, 'ticket with an added step is "changed"');
  assert.equal(new Set(idsOf(pack)).size, pack.tickets.length, 'ids stay unique');
  for (const t of v1.tickets) if (t.title !== '3.2 Events') assert.ok(idsOf(pack).includes(t.id), t.id + ' still present');
  assert.ok(!idsOf(pack).includes(v1.tickets.find((t) => t.title === '3.2 Events').id), 'a removed ticket id is not reused');
  assert.equal(diff.marks[oldWeb.id] != null, true);
});

test('a new sprint inserted at the start does not shift ids of the others (sprint and ticket ids are matched by name, not by position)', () => {
  const v1 = build(EXAMPLE_FILES), v2 = build([{ name: '00-intro.md', text: '# Sprint 0 - Welcome\n\nHi.\n\n## 0.1 Hello\n\n### Say hi\n\nHi!\n' }, ...EXAMPLE_FILES]);
  const { pack, diff } = matchPacks(v1, v2);
  assert.deepEqual(diff.sprints.added.length, 1);
  assert.ok(validatePack(pack).ok);
  for (const t of v1.tickets) assert.ok(idsOf(pack).includes(t.id), t.id);
  assert.deepEqual(pack.sprints.slice(1).map((s) => s.id).sort(), v1.sprints.map((s) => s.id).sort());
  assert.equal(new Set(pack.sprints.map((s) => s.id)).size, pack.sprints.length);
});

test('input packs are not changed', () => {
  const v1 = build(EXAMPLE_FILES), v2 = build(EXAMPLE_FILES_V2), a = JSON.stringify(v1), b = JSON.stringify(v2);
  matchPacks(v1, v2); assert.equal(JSON.stringify(v1), a); assert.equal(JSON.stringify(v2), b);
});

test('needs-first links follow the new ids', () => {
  const v1 = build(EXAMPLE_FILES), v2 = build(EXAMPLE_FILES_V2);
  const a = v2.tickets.find((t) => t.title === '1.2 Tags and structure'), b = v2.tickets.find((t) => t.title === '2.2 The box model');
  b.dependsOn = [a.id];
  const { pack } = matchPacks(v1, v2);
  const nb = pack.tickets.find((t) => t.title === '2.2 The box model'), na = pack.tickets.find((t) => t.title === '1.2 Tags and structure');
  assert.deepEqual(nb.dependsOn, [na.id]);
  assert.ok(validatePack(pack).ok);
});

import { packToFiles } from '../hosted/pack-md.js';
test('download as markdown and drop back: the same tutorial, nothing changes', () => {
  const v1 = build(EXAMPLE_FILES);
  const files = packToFiles(v1);
  assert.equal(files.length, v1.sprints.length);
  assert.match(files[0].name, /^01-/);
  const again = build(files);
  const { diff } = matchPacks(v1, again);
  assert.equal(diff.same, true, JSON.stringify(diff));
  const edited = files.map((f, i) => (i === 1 ? { ...f, text: f.text.replace('Create `index.html` with a heading and two paragraphs.', 'Create `index.html` with a heading, two paragraphs and an image.') } : f));
  const r = matchPacks(v1, build(edited)).diff;
  assert.equal(r.steps.changed, 1); assert.equal(r.tickets.added.length + r.tickets.removed.length, 0);
});
