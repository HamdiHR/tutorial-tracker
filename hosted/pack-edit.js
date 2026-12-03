// Edits to a tutorial pack before it is saved (the review editor). Pure functions, no imports: the browser and the tests use the same file.
// Every edit is a small plain object, so the editor keeps a list of them and "Undo" simply drops the last one:
//   { op: 'rename', kind: 'sprint'|'ticket'|'step', id, key?, title }   (step: id = ticket id, key = step key)
//   { op: 'body',   id, key, body }                                       text of one step
//   { op: 'delete', kind, id, key? }                                      a sprint takes its tickets with it
//   { op: 'move',   kind, id, key?, dir: -1|1 }                           up or down among its siblings
//   { op: 'kind',   id }                                                  ticket <-> reading only
//   { op: 'merge',  id }                                                  steps of this ticket join the ticket above it
// applyEdit never changes its input; it returns a new pack or throws an Error with a message meant for a person.
const clone = (x) => JSON.parse(JSON.stringify(x));
const fail = (m) => { throw new Error(m); };

const sprintAt = (p, id) => { const i = p.sprints.findIndex((s) => s.id === id); if (i < 0) fail('That sprint no longer exists.'); return i; };
const ticketAt = (p, id) => { const i = p.tickets.findIndex((t) => t.id === id); if (i < 0) fail('That ticket no longer exists.'); return i; };
const stepAt = (t, key) => { const i = t.steps.findIndex((s) => s.key === key); if (i < 0) fail('That step no longer exists.'); return i; };

function renumber(p) {
  p.sprints.forEach((s, i) => { if (s.ord != null) s.ord = i + 1; });
  const per = new Map();
  for (const t of p.tickets) {
    const n = (per.get(t.sprint) || 0); per.set(t.sprint, n + 1);
    if (t.ord != null) t.ord = n;
    t.steps.forEach((s, j) => { if (s.ord != null) s.ord = j; });
  }
}

function cleanTitle(v) {
  const t = String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (!t) fail('A title cannot be empty.');
  if (t.length > 300) fail('A title can have at most 300 characters.');
  return t;
}

const uniqKey = (t, base) => { let k = base, n = 2; while (t.steps.some((s) => s.key === k)) k = `${base}-${n++}`.slice(0, 64); return k; };
const stepKindFor = (ticketKind, k) => (ticketKind === 'ref' ? 'ref' : k === 'ref' ? 'step' : k);

export function applyEdit(pack, e) {
  const p = clone(pack);
  switch (e.op) {
    case 'rename': {
      const title = cleanTitle(e.title);
      if (e.kind === 'sprint') p.sprints[sprintAt(p, e.id)].title = title;
      else if (e.kind === 'ticket') p.tickets[ticketAt(p, e.id)].title = title;
      else { const t = p.tickets[ticketAt(p, e.id)]; t.steps[stepAt(t, e.key)].title = title; }
      break;
    }
    case 'body': {
      const t = p.tickets[ticketAt(p, e.id)];
      const body = String(e.body ?? '');
      if (body.length > 100000) fail('A step can have at most 100,000 characters.');
      if (body.includes('\u0000')) fail('The text contains a character that cannot be saved.');
      t.steps[stepAt(t, e.key)].body = body;
      break;
    }
    case 'delete': {
      if (e.kind === 'sprint') {
        if (p.sprints.length <= 1) fail('A tutorial needs at least one sprint.');
        const i = sprintAt(p, e.id); p.sprints.splice(i, 1);
        const gone = new Set(p.tickets.filter((t) => t.sprint === e.id).map((t) => t.id));
        p.tickets = p.tickets.filter((t) => !gone.has(t.id));
        for (const t of p.tickets) if (t.dependsOn) t.dependsOn = t.dependsOn.filter((d) => !gone.has(d));
      } else if (e.kind === 'ticket') {
        const i = ticketAt(p, e.id); p.tickets.splice(i, 1);
        for (const t of p.tickets) if (t.dependsOn) t.dependsOn = t.dependsOn.filter((d) => d !== e.id);
      } else {
        const t = p.tickets[ticketAt(p, e.id)];
        if (t.steps.length <= 1) fail('A ticket needs at least one step. Delete the ticket instead.');
        t.steps.splice(stepAt(t, e.key), 1);
      }
      if (!p.tickets.length) fail('A tutorial needs at least one ticket.');
      break;
    }
    case 'move': {
      const dir = e.dir < 0 ? -1 : 1;
      const swap = (arr, i, j) => { if (j < 0 || j >= arr.length) return false; [arr[i], arr[j]] = [arr[j], arr[i]]; return true; };
      if (e.kind === 'sprint') swap(p.sprints, sprintAt(p, e.id), sprintAt(p, e.id) + dir);
      else if (e.kind === 'ticket') {
        const i = ticketAt(p, e.id); // neighbours are the tickets of the same sprint, in list order
        let j = i + dir; while (j >= 0 && j < p.tickets.length && p.tickets[j].sprint !== p.tickets[i].sprint) j += dir;
        if (j >= 0 && j < p.tickets.length) swap(p.tickets, i, j);
      } else { const t = p.tickets[ticketAt(p, e.id)]; const i = stepAt(t, e.key); swap(t.steps, i, i + dir); }
      break;
    }
    case 'kind': {
      const t = p.tickets[ticketAt(p, e.id)];
      t.kind = t.kind === 'ref' ? 'ticket' : 'ref';
      for (const s of t.steps) s.kind = stepKindFor(t.kind, s.kind || 'step');
      break;
    }
    case 'merge': {
      const i = ticketAt(p, e.id); const t = p.tickets[i];
      let j = i - 1; while (j >= 0 && p.tickets[j].sprint !== t.sprint) j--;
      if (j < 0) fail('There is no ticket above this one in the same sprint to merge into.');
      const above = p.tickets[j];
      for (const s of t.steps) above.steps.push({ ...s, key: uniqKey(above, s.key), kind: stepKindFor(above.kind, s.kind || 'step') });
      p.tickets.splice(i, 1);
      for (const x of p.tickets) if (x.dependsOn) x.dependsOn = x.dependsOn.map((d) => (d === t.id ? above.id : d)).filter((d, k, a) => d !== x.id && a.indexOf(d) === k);
      break;
    }
    default: fail('Unknown edit.');
  }
  renumber(p);
  return p;
}

/** Replays a list of edits; an edit that no longer fits (its target is gone) is dropped and counted. */
export function applyEdits(pack, edits) {
  let p = pack; const kept = []; let dropped = 0;
  for (const e of edits) { try { p = applyEdit(p, e); kept.push(e); } catch { dropped++; } }
  return { pack: p, edits: kept, dropped };
}
