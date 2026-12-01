// Converts between a tutorial pack and the engine's content tables (sprints, tickets, steps) in SQLite.
// Used by scripts/seed-builtin-pack.js (content.db -> pack) and by the engine (pack -> content tables, phase 2).
// Node's node:sqlite and the browser's SQLite WASM both expose prepare/run/all, but this file only touches a handle with exec(sql) and prepare(sql).{all,run}.
const J = (s, d) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };

/** Read sprints/tickets/steps from an open engine database (no personal state) into a pack. */
export function dbToPack(db, { title, description = '', lang = 'en' } = {}) {
  const sprints = db.prepare('SELECT id, ord, title, file, head FROM sprints ORDER BY ord, id').all()
    .map((s) => ({ id: s.id, title: s.title, ord: s.ord, file: s.file, ...(s.head ? { head: s.head } : {}) }));
  const stepsBy = new Map();
  for (const s of db.prepare('SELECT ticket_id, key, ord, kind, orig_title, heading_raw, lead, tail, orig_body FROM steps ORDER BY ticket_id, ord, id').all()) {
    const lead = J(s.lead, []), tail = J(s.tail, []);
    (stepsBy.get(s.ticket_id) || stepsBy.set(s.ticket_id, []).get(s.ticket_id)).push({
      key: s.key, title: s.orig_title, body: s.orig_body, kind: s.kind, ord: s.ord,
      ...(s.heading_raw ? { headingRaw: s.heading_raw } : {}), ...(lead.length ? { lead } : {}), ...(tail.length ? { tail } : {}),
    });
  }
  const tickets = db.prepare('SELECT id, sprint_id, ord, kind, title, heading_raw, deferred FROM tickets ORDER BY sprint_id, ord, id').all()
    .map((t) => ({ id: t.id, sprint: t.sprint_id, ord: t.ord, kind: t.kind, title: t.title, headingRaw: t.heading_raw, ...(t.deferred ? { deferred: true } : {}), steps: stepsBy.get(t.id) || [] }));
  return { schema: 1, title, description, lang, sprints, tickets };
}

/** Fill an engine database (tables already created, empty) from a pack. Inserts in pack order, so step ids are 1, 2, 3 ... in reading order. */
export function loadPack(db, pack) {
  const insSprint = db.prepare('INSERT INTO sprints (id, ord, title, file, head) VALUES (?,?,?,?,?)');
  const insTicket = db.prepare('INSERT INTO tickets (id, sprint_id, ord, kind, title, heading_raw, deferred) VALUES (?,?,?,?,?,?,?)');
  const insStep = db.prepare('INSERT INTO steps (ticket_id, key, ord, kind, title, orig_title, heading_raw, lead, tail, orig_body, body) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  db.exec('BEGIN');
  try {
    pack.sprints.forEach((s, i) => insSprint.run(s.id, s.ord ?? i, s.title, s.file ?? '', s.head ?? ''));
    const perSprint = new Map();
    for (const t of pack.tickets) {
      const n = perSprint.get(t.sprint) ?? 0; perSprint.set(t.sprint, n + 1);
      insTicket.run(t.id, t.sprint, t.ord ?? n, t.kind ?? 'ticket', t.title, t.headingRaw ?? t.title, t.deferred ? 1 : 0);
      t.steps.forEach((st, i) => insStep.run(t.id, st.key, st.ord ?? i, st.kind ?? 'step', st.title, st.title, st.headingRaw ?? null, JSON.stringify(st.lead ?? []), JSON.stringify(st.tail ?? []), st.body, st.body));
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
