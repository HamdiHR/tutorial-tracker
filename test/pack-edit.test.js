import test from 'node:test';
import assert from 'node:assert/strict';
import { importMarkdown } from '../hosted/import-md.js';
import { applyEdit, applyEdits } from '../hosted/pack-edit.js';
import { validatePack } from '../hosted/pack.js';

const MD = '# T\n\n## Part A\n\n### One\n\n#### a1\n\nx\n\n#### a2\n\ny\n\n### Two\n\n#### b1\n\nz\n\n### Three\n\n#### c1\n\nw\n\n## Part B\n\n### Four\n\n#### d1\n\nv\n';
const base = () => importMarkdown(MD).pack;
const ok = (p) => { const v = validatePack(p); assert.ok(v.ok, v.errors.join()); return p; };
const titles = (p) => p.tickets.map((t) => t.title);

test('applyEdit never changes its input and every result is a valid pack', () => {
  const p = base(); const before = JSON.stringify(p);
  for (const e of [
    { op: 'rename', kind: 'sprint', id: '1', title: 'Renamed' }, { op: 'rename', kind: 'ticket', id: 'S1-one', title: 'Uno' },
    { op: 'rename', kind: 'step', id: 'S1-one', key: 'a1', title: 'First' }, { op: 'body', id: 'S1-one', key: 'a1', body: 'new **text**' },
    { op: 'move', kind: 'ticket', id: 'S1-one', dir: 1 }, { op: 'kind', id: 'S1-two' }, { op: 'merge', id: 'S1-two' },
    { op: 'delete', kind: 'ticket', id: 'S1-three' }, { op: 'delete', kind: 'sprint', id: '2' }, { op: 'delete', kind: 'step', id: 'S1-one', key: 'a2' },
  ]) ok(applyEdit(p, e));
  assert.equal(JSON.stringify(p), before);
});

test('rename and body edits land where they should; titles are cleaned and checked', () => {
  const p = applyEdit(applyEdit(base(), { op: 'rename', kind: 'ticket', id: 'S1-one', title: '  Uno\n' }), { op: 'body', id: 'S1-one', key: 'a2', body: 'changed' });
  assert.equal(p.tickets[0].title, 'Uno');
  assert.equal(p.tickets[0].steps[1].body, 'changed');
  assert.throws(() => applyEdit(base(), { op: 'rename', kind: 'sprint', id: '1', title: '   ' }), /empty/);
  assert.throws(() => applyEdit(base(), { op: 'rename', kind: 'sprint', id: '1', title: 'x'.repeat(301) }), /300/);
  assert.throws(() => applyEdit(base(), { op: 'body', id: 'S1-one', key: 'a1', body: 'a\u0000b' }), /cannot be saved/);
  assert.throws(() => applyEdit(base(), { op: 'rename', kind: 'ticket', id: 'nope', title: 'x' }), /no longer exists/);
});

test('move swaps within the same sprint only, and stops at the ends', () => {
  let p = applyEdit(base(), { op: 'move', kind: 'ticket', id: 'S1-one', dir: 1 });
  assert.deepEqual(titles(p), ['Two', 'One', 'Three', 'Four']);
  p = applyEdit(p, { op: 'move', kind: 'ticket', id: 'S1-three', dir: 1 }); // last of its sprint: nothing to swap with
  assert.deepEqual(titles(p), ['Two', 'One', 'Three', 'Four']);
  p = applyEdit(p, { op: 'move', kind: 'sprint', id: '2', dir: -1 });
  assert.deepEqual(p.sprints.map((s) => s.id), ['2', '1']);
  p = applyEdit(p, { op: 'move', kind: 'step', id: 'S1-one', key: 'a1', dir: 1 });
  assert.deepEqual(p.tickets.find((t) => t.id === 'S1-one').steps.map((s) => s.key), ['a2', 'a1']);
});

test('delete: sprint takes its tickets, last step/sprint/ticket are protected, dependsOn is cleaned', () => {
  let p = base(); p.tickets[1].dependsOn = ['S1-one']; p.tickets[2].dependsOn = ['S1-two'];
  const d = applyEdit(p, { op: 'delete', kind: 'ticket', id: 'S1-one' });
  assert.deepEqual(d.tickets[0].dependsOn, []);
  assert.deepEqual(titles(applyEdit(base(), { op: 'delete', kind: 'sprint', id: '1' })), ['Four']);
  assert.throws(() => applyEdit(base(), { op: 'delete', kind: 'step', id: 'S1-two', key: 'b1' }), /at least one step/);
  const one = applyEdit(base(), { op: 'delete', kind: 'sprint', id: '1' });
  assert.throws(() => applyEdit(one, { op: 'delete', kind: 'sprint', id: '2' }), /at least one sprint/);
});

test('kind toggles reading-only and fixes step kinds; merge joins steps with unique keys', () => {
  let p = applyEdit(base(), { op: 'kind', id: 'S1-two' });
  assert.equal(p.tickets[1].kind, 'ref'); assert.equal(p.tickets[1].steps[0].kind, 'ref');
  p = applyEdit(p, { op: 'kind', id: 'S1-two' });
  assert.equal(p.tickets[1].kind, 'ticket'); assert.equal(p.tickets[1].steps[0].kind, 'step');
  const q = base(); q.tickets[1].steps[0].key = 'a1'; // same key as in the ticket above
  const m = ok(applyEdit(q, { op: 'merge', id: 'S1-two' }));
  assert.deepEqual(m.tickets[0].steps.map((s) => s.key), ['a1', 'a2', 'a1-2']);
  assert.equal(m.tickets.length, 3);
  assert.throws(() => applyEdit(base(), { op: 'merge', id: 'S1-one' }), /no ticket above/);
  assert.throws(() => applyEdit(base(), { op: 'merge', id: 'S2-four' }), /no ticket above/); // the ticket above is in another sprint
});

test('ord numbers stay consecutive; applyEdits drops edits whose target is gone', () => {
  const p = base(); p.sprints.forEach((s, i) => { s.ord = i + 1; }); p.tickets.forEach((t) => { t.ord = 99; });
  const m = applyEdit(p, { op: 'move', kind: 'ticket', id: 'S1-one', dir: 1 });
  assert.deepEqual(m.tickets.filter((t) => t.sprint === '1').map((t) => t.ord), [0, 1, 2]);
  const r = applyEdits(base(), [{ op: 'delete', kind: 'ticket', id: 'S1-one' }, { op: 'rename', kind: 'ticket', id: 'S1-one', title: 'x' }, { op: 'rename', kind: 'ticket', id: 'S1-two', title: 'Deux' }]);
  assert.equal(r.dropped, 1); assert.equal(r.edits.length, 2); assert.equal(r.pack.tickets[0].title, 'Deux');
});

test('hostile text in edits stays inert data (it is only ever rendered by the safe renderer)', () => {
  const evil = '<img src=x onerror=alert(1)><script>alert(1)</script>';
  const p = ok(applyEdit(applyEdit(base(), { op: 'body', id: 'S1-one', key: 'a1', body: evil }), { op: 'rename', kind: 'ticket', id: 'S1-one', title: evil }));
  assert.equal(p.tickets[0].steps[0].body, evil); assert.equal(p.tickets[0].title, evil);
});
