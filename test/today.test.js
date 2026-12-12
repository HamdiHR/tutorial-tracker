import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, urgency } from '../web/src/today-data.js';

const t = { id: 'a', slug: 'a', title: 'A' };
const ov = { totals: { steps: 10, stepsDone: 4 }, doneToday: 2, streak: 3, current: { ticketId: 'S1-x', title: 'X', done: 1, total: 3 }, nextUp: [{ id: 'S1-y', title: 'Y', done: 0, total: 2 }, { id: 'S1-z', title: 'Z', done: 0, total: 1 }, { id: 'S1-w', title: 'W', done: 0, total: 1 }] };

test('today: summary keeps only what the page needs', () => {
  const s = summarize(t, ov, { schedule: { today: { dueTickets: 2, overdue: 1, expectedSteps: 5, actualSteps: 4, isWorkday: true, next: [{ id: 'S1-x', title: 'X', due: '2026-12-10', extra: 1 }] } } });
  assert.equal(s.done, 4); assert.equal(s.doneToday, 2); assert.equal(s.current.id, 'S1-x'); assert.equal(s.next.length, 2);
  assert.deepEqual(s.plan.dueNow, [{ id: 'S1-x', title: 'X', due: '2026-12-10' }]); assert.equal(s.plan.overdue, 1);
});
test('today: no plan and nothing current still summarize', () => {
  const s = summarize(t, { totals: { steps: 0, stepsDone: 0 } }, null);
  assert.equal(s.plan, null); assert.equal(s.current, null); assert.deepEqual(s.next, []); assert.equal(s.doneToday, 0);
});
test('today: overdue first, then due, then done today', () => {
  const mk = (id, overdue, due, doneToday) => ({ id, doneToday, plan: { overdue, due } });
  const list = [mk('c', 0, 0, 5), mk('b', 0, 2, 0), mk('a', 1, 1, 0), mk('d', 0, 0, 0)].sort(urgency).map((x) => x.id);
  assert.deepEqual(list, ['a', 'b', 'c', 'd']);
});

import { globalPlayer, planTotals } from '../web/src/today-data.js';
import { playerOf, xpOf } from '../server/badges.js';
test('today: the global level uses the engine curve on the summed XP', () => {
  for (const xp of [0, 10, 500, 2000, 12345]) assert.deepEqual(globalPlayer([{ xp: xp - 1 > 0 ? xp - 1 : 0 }, { xp: xp ? 1 : 0 }]), playerOf({ steps: xp / 10, tickets: 0, sprints: 0, edits: 0, notes: 0, driftResolved: 0 }));
  assert.equal(xpOf({ steps: 1, tickets: 0, sprints: 0, edits: 0, notes: 0, driftResolved: 0 }), 10);
});
test('today: all plans together say ahead or behind', () => {
  const r = [{ plan: { expected: 10, actual: 6, workday: true } }, { plan: { expected: 4, actual: 7, workday: true } }, { plan: null }];
  assert.deepEqual(planTotals(r), { plans: 2, expected: 14, actual: 13, behind: 1, ahead: 0 });
  assert.equal(planTotals([{ plan: null }]).plans, 0);
});
