// Updating a tutorial: match the NEW pack (from re-imported files) against the OLD one and give matched sprints, tickets and steps the OLD
// ids, so what the person already ticked, noted or edited (stored under ticket id + step key) follows them into the new version.
// Pure (browser and Node); never changes its input. Returns {pack, diff}: the new pack with old ids where things match, and what changed.

const norm = (s) => String(s ?? '').toLowerCase().replace(/^\s*(sprint|part|week|day|chapter|module)?\s*\d+(\.\d+)*\s*[-:.)–—]?\s*/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const same = (a, b) => flat(a.body) === flat(b.body) && flat(a.title) === flat(b.title);

/** pair(newList, oldList, rules...): each rule is (n, o) => boolean; first unused old that satisfies the earliest rule wins. Returns Map(new -> old). */
function pairUp(news, olds, rules) {
  const m = new Map(), used = new Set();
  for (const rule of rules) for (const n of news) {
    if (m.has(n)) continue;
    const o = olds.find((x) => !used.has(x) && rule(n, x));
    if (o) { m.set(n, o); used.add(o); }
  }
  return m;
}
const jaccard = (a, b) => { const A = new Set(a), B = new Set(b); if (!A.size || !B.size) return 0; let i = 0; for (const x of A) if (B.has(x)) i++; return i / (A.size + B.size - i); };
const fresh = (base, taken) => { let id = base, n = 2; while (taken.has(id)) id = `${base.slice(0, 58)}-${n++}`; taken.add(id); return id; };

export function matchPacks(oldPack, newPack) {
  const np = structuredClone(newPack);
  const diff = { sprints: { added: [], removed: [], renamed: [] }, tickets: { added: [], removed: [], renamed: [], moved: [], changed: [] }, steps: { added: 0, removed: 0, changed: 0 }, marks: {}, markNew: {}, same: false };

  // --- sprints
  const sprintPair = pairUp(np.sprints, oldPack.sprints, [(n, o) => norm(n.title) === norm(o.title) && norm(n.title) !== '']);
  const restN = np.sprints.filter((s) => !sprintPair.has(s)), usedO = new Set(sprintPair.values()), restO = oldPack.sprints.filter((s) => !usedO.has(s));
  if (restN.length && restN.length === restO.length) restN.forEach((s, i) => { sprintPair.set(s, restO[i]); diff.sprints.renamed.push({ from: restO[i].title, to: s.title }); });
  const takenS = new Set(oldPack.sprints.map((s) => s.id));
  const sprintFinal = new Map();
  for (const s of np.sprints) if (sprintPair.has(s)) sprintFinal.set(s.id, sprintPair.get(s).id);
  for (const s of np.sprints) if (!sprintPair.has(s)) { sprintFinal.set(s.id, fresh(String(s.id), takenS)); diff.sprints.added.push(s.title); }
  for (const o of oldPack.sprints) if (![...sprintPair.values()].includes(o)) diff.sprints.removed.push(o.title);
  const sprintOfNew = new Map(np.sprints.map((s) => [s.id, s]));

  // --- tickets: same id and title, then same title in the matched sprint, then same title anywhere (moved), then same steps under another name
  const oldSprintTitle = new Map(oldPack.sprints.map((s) => [s.id, s.title]));
  const oldInSprint = (o, ns) => sprintPair.get(sprintOfNew.get(ns))?.id === o.sprint;
  const stepSet = (t) => t.steps.map((s) => norm(s.title)).filter(Boolean);
  const ticketPair = pairUp(np.tickets, oldPack.tickets, [
    (n, o) => n.id === o.id && norm(n.title) === norm(o.title),
    (n, o) => norm(n.title) === norm(o.title) && norm(n.title) !== '' && oldInSprint(o, n.sprint),
    (n, o) => norm(n.title) === norm(o.title) && norm(n.title) !== '',
    (n, o) => oldInSprint(o, n.sprint) && jaccard(stepSet(n), stepSet(o)) >= 0.5,
  ]);
  const takenT = new Set(oldPack.tickets.map((t) => t.id));
  const ticketFinal = new Map();
  for (const t of np.tickets) if (ticketPair.has(t)) ticketFinal.set(t.id, ticketPair.get(t).id);
  for (const t of np.tickets) if (!ticketPair.has(t)) ticketFinal.set(t.id, fresh(t.id, takenT));
  const matchedOld = new Set(ticketPair.values());
  for (const o of oldPack.tickets) if (!matchedOld.has(o)) { diff.tickets.removed.push({ id: o.id, title: o.title, steps: o.steps.length }); diff.steps.removed += o.steps.length; }

  for (const t of np.tickets) {
    const o = ticketPair.get(t), oldId = t.id;
    if (!o) { diff.tickets.added.push({ id: ticketFinal.get(oldId), title: t.title, sprint: sprintOfNew.get(t.sprint)?.title }); diff.marks[ticketFinal.get(oldId)] = 'added'; diff.markNew[oldId] = 'added'; diff.steps.added += t.steps.length; continue; }
    // steps: same key, then same title, then same text under another title
    const stepPair = pairUp(t.steps, o.steps, [(n, x) => n.key === x.key, (n, x) => norm(n.title) === norm(x.title) && norm(n.title) !== '', (n, x) => flat(n.body) !== '' && flat(n.body) === flat(x.body)]);
    const takenK = new Set(o.steps.map((s) => s.key)); let changedSteps = 0;
    for (const s of t.steps) {
      const x = stepPair.get(s);
      if (x) { if (!same(s, x)) { changedSteps++; diff.steps.changed++; } s.key = x.key; } else { diff.steps.added++; s.key = fresh(s.key, takenK); }
    }
    const usedX = new Set(stepPair.values()); diff.steps.removed += o.steps.filter((x) => !usedX.has(x)).length;
    const mark = [];
    if (flat(o.title) !== flat(t.title)) { diff.tickets.renamed.push({ id: o.id, from: o.title, to: t.title }); mark.push('renamed'); }
    const from = oldSprintTitle.get(o.sprint), to = sprintOfNew.get(t.sprint)?.title;
    if (!oldInSprint(o, t.sprint)) { diff.tickets.moved.push({ id: o.id, title: t.title, from, to }); mark.push('moved'); }
    if (changedSteps || t.steps.length !== o.steps.length || o.steps.some((x) => !usedX.has(x))) { diff.tickets.changed.push({ id: o.id, title: t.title, steps: changedSteps + Math.abs(t.steps.length - o.steps.length) }); mark.push('changed'); }
    if (mark.length) { diff.marks[o.id] = mark[mark.length - 1]; diff.markNew[oldId] = mark[mark.length - 1]; }
  }
  // --- apply the final ids
  for (const s of np.sprints) s.id = sprintFinal.get(s.id);
  for (const t of np.tickets) { t.sprint = sprintFinal.get(t.sprint) ?? t.sprint; }
  const oldIdOf = new Map(np.tickets.map((t) => [t, ticketFinal.get(t.id)]));
  for (const t of np.tickets) if (Array.isArray(t.dependsOn)) { const d = t.dependsOn.map((x) => ticketFinal.get(x)).filter(Boolean); if (d.length) t.dependsOn = d; else delete t.dependsOn; }
  for (const t of np.tickets) t.id = oldIdOf.get(t);
  const n = diff.tickets, sp = diff.sprints;
  diff.same = !(sp.added.length || sp.removed.length || sp.renamed.length || n.added.length || n.removed.length || n.renamed.length || n.moved.length || n.changed.length || diff.steps.added || diff.steps.removed || diff.steps.changed)
    && flat(oldPack.title) === flat(np.title) && flat(oldPack.description) === flat(np.description) && JSON.stringify(oldPack.tickets.map((t) => t.id)) === JSON.stringify(np.tickets.map((t) => t.id));
  return { pack: np, diff };
}
