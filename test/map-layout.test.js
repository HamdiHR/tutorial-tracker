import test from 'node:test';
import assert from 'node:assert/strict';
import { layout, edges } from '../web/src/map-layout.js';
import { importMarkdown } from '../hosted/import-md.js';
import { mergePacks } from '../hosted/pack-merge.js';
import { EXAMPLE_FILES } from '../web/src/example.js';

const pack = () => mergePacks(EXAMPLE_FILES.map((f) => ({ name: f.name, pack: importMarkdown(f.text).pack })), { title: 'Ex' }).pack;

test('one lane per sprint, one box per ticket, boxes never overlap', () => {
  const p = pack(), lay = layout(p);
  assert.equal(lay.lanes.length, p.sprints.length);
  assert.equal(lay.lanes.flatMap((l) => l.nodes).length, p.tickets.length);
  const boxes = lay.lanes.flatMap((l) => l.nodes);
  for (const a of boxes) for (const b of boxes) if (a !== b && a.x === b.x) assert.ok(Math.abs(a.y - b.y) >= 58, 'same lane boxes are apart');
  assert.ok(lay.width > 0 && lay.height > 0);
});

test('arrows: reading order inside a sprint, one link into the next sprint, needs-first links', () => {
  const p = pack();
  const a = p.tickets[1], b = p.tickets[p.tickets.length - 1];
  b.dependsOn = [a.id, 'S9-missing'];
  const lay = layout(p), es = edges(lay);
  const inLane = p.tickets.filter((t) => t.sprint === p.sprints[0].id).length;
  assert.equal(es.filter((e) => e.kind === 'order').length, p.tickets.length - p.sprints.length);
  assert.equal(es.filter((e) => e.kind === 'next').length, p.sprints.length - 1);
  assert.ok(inLane >= 1);
  const needs = es.filter((e) => e.kind === 'needs');
  assert.equal(needs.length, 1, 'the unknown id is ignored');
  assert.equal(needs[0].from.ticket.id, a.id); assert.equal(needs[0].to.ticket.id, b.id);
});

test('a very long sprint is cut with a "more" count instead of drawing everything', () => {
  const p = pack();
  const base = p.tickets[0];
  for (let i = 0; i < 60; i++) p.tickets.push({ ...structuredClone(base), id: `S1-extra-${i}`, ord: 100 + i });
  const lane = layout(p).lanes[0];
  assert.equal(lane.nodes.length, 30); assert.ok(lane.more >= 30);
});
