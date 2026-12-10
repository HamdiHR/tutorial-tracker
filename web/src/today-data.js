// Pure helpers of the Today page (no DOM, so they can be unit tested).
/** What the page needs from one tutorial's overview and plan answers (kept small: it is cached). */
export function summarize(t, ov, plan) {
  const td = plan?.schedule?.today || null;
  return {
    id: t.id, slug: t.slug, title: t.title,
    done: ov.totals.stepsDone, total: ov.totals.steps, doneToday: ov.doneToday || 0, streak: ov.streak || 0,
    current: ov.current ? { id: ov.current.ticketId, title: ov.current.title, done: ov.current.done, total: ov.current.total } : null,
    next: (ov.nextUp || []).slice(0, 2).map((x) => ({ id: x.id, title: x.title, done: x.done, total: x.total })),
    plan: td ? { due: td.dueTickets, overdue: td.overdue, expected: td.expectedSteps, actual: td.actualSteps, workday: td.isWorkday, dueNow: (td.next || []).slice(0, 3).map((x) => ({ id: x.id, title: x.title, due: x.due })) } : null,
  };
}

/** Most urgent first: overdue, then due today, then the ones I touched today, then the rest in library order. */
export const urgency = (a, b) => ((b.plan?.overdue || 0) - (a.plan?.overdue || 0)) || ((b.plan?.due || 0) - (a.plan?.due || 0)) || (b.doneToday - a.doneToday);
