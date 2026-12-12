// Pure helpers of the Today page (no DOM, so they can be unit tested).
/** What the page needs from one tutorial's overview and plan answers (kept small: it is cached). */
export function summarize(t, ov, plan) {
  const td = plan?.schedule?.today || null;
  return {
    id: t.id, slug: t.slug, title: t.title,
    xp: ov.player?.xp || 0, level: ov.player?.level || 1, done: ov.totals.stepsDone, total: ov.totals.steps, doneToday: ov.doneToday || 0, streak: ov.streak || 0,
    current: ov.current ? { id: ov.current.ticketId, title: ov.current.title, done: ov.current.done, total: ov.current.total } : null,
    next: (ov.nextUp || []).slice(0, 2).map((x) => ({ id: x.id, title: x.title, done: x.done, total: x.total })),
    plan: td ? { due: td.dueTickets, overdue: td.overdue, expected: td.expectedSteps, actual: td.actualSteps, workday: td.isWorkday, dueNow: (td.next || []).slice(0, 3).map((x) => ({ id: x.id, title: x.title, due: x.due })) } : null,
  };
}

/** Most urgent first: overdue, then due today, then the ones I touched today, then the rest in library order. */
export const urgency = (a, b) => ((b.plan?.overdue || 0) - (a.plan?.overdue || 0)) || ((b.plan?.due || 0) - (a.plan?.due || 0)) || (b.doneToday - a.doneToday);

// One global level: the XP of every tutorial added up, with the same level curve as the engine (server/badges.js playerOf).
const levelStart = (l) => 50 * l * (l - 1);
export function globalPlayer(rows) {
  const xp = rows.reduce((n, r) => n + (r.xp || 0), 0);
  const level = Math.max(1, Math.floor((1 + Math.sqrt(1 + xp / 12.5)) / 2));
  const title = level < 3 ? 'Rookie' : level < 5 ? 'Builder' : level < 8 ? 'Engineer' : level < 12 ? 'Architect' : 'Master';
  return { xp, level, title, levelStart: levelStart(level), levelNext: levelStart(level + 1) };
}

/** All plans together: steps the plans expected by today, steps actually done, so one number says if you are ahead or behind overall. Tutorials without a plan are not counted. */
export function planTotals(rows) {
  const planned = rows.filter((r) => r.plan && r.plan.workday !== false && Number.isFinite(r.plan.expected));
  const expected = planned.reduce((n, r) => n + r.plan.expected, 0), actual = planned.reduce((n, r) => n + (r.plan.actual || 0), 0);
  return { plans: planned.length, expected, actual, behind: Math.max(0, expected - actual), ahead: Math.max(0, actual - expected) };
}
