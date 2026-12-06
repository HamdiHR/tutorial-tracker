// Joins the packs of several files into one pack: every file's sprints follow each other, in the order given.
// Sprint ids are renumbered 1..n, ticket ids keep their slug but follow their sprint ("S3-box-model"), and "needs first" links are carried over.
// Pure (browser and Node); never changes its input.

const humanFile = (name) => String(name || '').replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();

/** items: [{name, pack}] in the order they should appear. Returns {pack, files: [{name, sprints:[sprintId], tickets, steps}]}. */
export function mergePacks(items, { title = '', description = '', lang = 'en' } = {}) {
  const sprints = [], tickets = [], ids = new Set(), files = [];
  let next = 0;
  for (const { name, pack } of items) {
    const sprintMap = new Map(), idMap = new Map();
    const mine = { name, sprints: [], tickets: 0, steps: 0 };
    for (const sp of pack.sprints) {
      const id = String(++next); sprintMap.set(sp.id, id); mine.sprints.push(id);
      const generic = !sp.title || sp.title === 'Start';
      sprints.push({ ...structuredClone(sp), id, ord: next, title: generic ? humanFile(name) || 'Sprint ' + next : sp.title });
    }
    const made = [];
    for (const t of pack.tickets) {
      const sprint = sprintMap.get(t.sprint);
      if (!sprint) continue; // a ticket whose sprint is missing cannot be placed
      const slug = /^S[^-]*-(.+)$/.exec(t.id)?.[1] || t.id;
      let id = `S${sprint}-${slug}`.slice(0, 64), n = 2;
      while (ids.has(id)) id = `S${sprint}-${slug}`.slice(0, 58) + '-' + n++;
      ids.add(id); idMap.set(t.id, id);
      made.push({ old: t, copy: { ...structuredClone(t), id, sprint } });
    }
    for (const { old, copy } of made) {
      if (Array.isArray(old.dependsOn)) { const d = old.dependsOn.map((x) => idMap.get(x)).filter(Boolean); if (d.length) copy.dependsOn = d; else delete copy.dependsOn; }
      tickets.push(copy); mine.tickets++; mine.steps += copy.steps.length;
    }
    files.push(mine);
  }
  const perSprint = new Map();
  for (const t of tickets) { t.ord = perSprint.get(t.sprint) || 0; perSprint.set(t.sprint, t.ord + 1); }
  const pack = { schema: 1, title: String(title || '').trim().slice(0, 200) || 'Imported tutorial', lang, sprints, tickets };
  if (description) pack.description = String(description).slice(0, 2000);
  return { pack, files };
}
