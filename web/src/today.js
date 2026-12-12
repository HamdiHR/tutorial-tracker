// Today across all my tutorials (hosted app): per active tutorial what I did today, where to continue and what the plan says is due.
// Each tutorial is asked for its own numbers (overview + plan); the last answers are kept on this device so the page also opens offline.
import { h, bar } from './dom.js';
import { S } from './state.js';
import { api } from './api.js';
import { todayStr } from './dates.js';
import { summarize, urgency, globalPlayer, planTotals } from './today-data.js';

const KEY = 'tt.today';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } };
const keep = (c) => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch {} };

export async function todayView(root) {
  const lib = (S.library || []).filter((t) => (t.status || 'active') === 'active');
  const paused = (S.library || []).filter((t) => t.status === 'paused').length;
  const cache = load(), day = todayStr();
  const box = h('div', { class: 'today-list' });
  const head = h('div', { class: 'today-head' });
  const me = h('div', { class: 'today-me', dataset: { me: '1' } });
  const stamp = h('p', { class: 'muted small', role: 'status' });
  root.replaceChildren(h('div', { class: 'pad today' }, h('h1', {}, 'Today'),
    h('p', { class: 'muted' }, 'Everything you follow, in one place: what you did today, where to continue, and what the plan says is due.'), me, head, stamp, box,
    paused ? h('p', { class: 'muted small' }, `${paused} paused tutorial${paused === 1 ? ' is' : 's are'} not shown. `, h('a', { href: '#/library' }, 'Manage')) : null));

  const rows = new Map(); let offline = false;
  const draw = () => {
    const list = [...rows.values()].sort(urgency);
    const sum = (f) => list.reduce((n, r) => n + f(r), 0);
    const g = globalPlayer(list), pt = planTotals(list);
    me.replaceChildren(
      h('div', { class: 'today-me-top' }, h('strong', {}, `Level ${g.level} · ${g.title}`), h('span', { class: 'muted small' }, `${g.xp} XP in all tutorials`)),
      bar(g.xp - g.levelStart, g.levelNext - g.levelStart),
      h('p', { class: 'muted small' }, `${g.levelNext - g.xp} XP to level ${g.level + 1}.`,
        pt.plans ? (pt.behind ? ` Together your ${pt.plans} plan${pt.plans === 1 ? '' : 's'} expected ${pt.expected} steps by today and you have ${pt.actual}: ${pt.behind} behind.` : ` Together your ${pt.plans} plan${pt.plans === 1 ? '' : 's'} expected ${pt.expected} steps by today and you have ${pt.actual}: on track${pt.ahead ? `, ${pt.ahead} ahead` : ''}.`) : ' No tutorial has a plan yet.'));
    head.replaceChildren(
      h('div', { class: 'today-stat' }, h('strong', {}, sum((r) => r.doneToday)), h('span', { class: 'muted small' }, 'steps done today')),
      h('div', { class: 'today-stat' + (sum((r) => r.plan?.overdue || 0) ? ' bad' : '') }, h('strong', {}, sum((r) => r.plan?.overdue || 0)), h('span', { class: 'muted small' }, 'tickets overdue')),
      h('div', { class: 'today-stat' }, h('strong', {}, sum((r) => r.plan?.due || 0)), h('span', { class: 'muted small' }, 'due by today')),
      h('div', { class: 'today-stat' }, h('strong', {}, Math.max(0, ...list.map((r) => r.streak))), h('span', { class: 'muted small' }, 'best streak (days)')));
    box.replaceChildren(...list.map((r) => {
      const go = (ticket) => `#/open/${encodeURIComponent(r.slug)}${ticket ? '/' + encodeURIComponent(ticket) : ''}`;
      const pl = r.plan;
      return h('section', { class: 'today-card' + (pl?.overdue ? ' late' : ''), dataset: { slug: r.slug } },
        h('div', { class: 'today-top' }, h('a', { class: 'today-title', href: go() }, r.title),
          pl ? h('span', { class: 'badge' + (pl.overdue ? '' : ' soft') }, pl.overdue ? `${pl.overdue} overdue` : pl.due ? `${pl.due} due` : 'on track') : h('span', { class: 'badge soft' }, 'no plan'),
          r.doneToday ? h('span', { class: 'badge soft' }, `${r.doneToday} done today`) : null, h('span', { class: 'badge soft', title: 'XP in this tutorial' }, `Lv ${r.level} · ${r.xp} XP`)),
        bar(r.done, r.total),
        h('p', { class: 'muted small' }, `${r.done} of ${r.total} steps`, pl && pl.workday ? ` · plan expects ${pl.expected} by today, you have ${pl.actual}` : ''),
        r.current ? h('a', { class: 'btn primary today-go', href: go(r.current.id), dataset: { continue: '1' } }, `Continue: ${r.current.title} (${r.current.done}/${r.current.total})`) : h('a', { class: 'btn', href: go() }, 'Open'),
        pl && pl.dueNow.length ? h('ul', { class: 'today-next' }, ...pl.dueNow.map((x) => h('li', {}, h('a', { href: go(x.id) }, x.title), h('span', { class: 'muted small' }, ' due ' + x.due)))) : (r.next.length ? h('ul', { class: 'today-next' }, ...r.next.map((x) => h('li', {}, h('a', { href: go(x.id) }, x.title), h('span', { class: 'muted small' }, ` ${x.done}/${x.total}`)))) : null));
    }));
    stamp.textContent = offline ? 'Offline: showing the last numbers saved on this device.' : '';
  };
  for (const t of lib) if (cache[t.id]?.s) rows.set(t.id, cache[t.id].s); // instant first paint from the last visit
  draw();
  await Promise.all(lib.map(async (t) => {
    try {
      const ov = await api.overviewOf(t.id);
      let plan = null; try { plan = await api.planOf(t.id, day); } catch (e) { if (e.network) throw e; }
      const s = summarize(t, ov, plan); rows.set(t.id, s); cache[t.id] = { s, at: Date.now() };
    } catch (e) { if (e.network) offline = true; }
  }));
  keep(cache); draw();
}
