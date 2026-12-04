// Tutorial packs: ONE immutable JSON document per tutorial version (pack schema v1).
// Pure functions, no imports, so the same file validates on the server, in the browser engine and in tests.
//
// { schema: 1, title, description?, lang?,
//   sprints: [{ id, title, goal?, ord?, file?, head? }],
//   tickets: [{ id, sprint, title, kind?: 'ticket'|'ref', ord?, headingRaw?, deferred?, summary?, estimateMin?, labels?, dependsOn?,
//               steps: [{ key, title, body, kind?: 'intro'|'step'|'verify'|'ref', ord?, headingRaw?, lead?, tail?, estimateMin? }] }] }
// Ids and keys are STABLE slugs (not positions), so re-importing an edited document matches old steps and drift shows what changed.
export const PACK_LIMITS = { bytes: 4 * 1024 * 1024, steps: 3000, tickets: 1500, sprints: 200, stepBody: 100000, title: 300, description: 2000 };
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const TICKET_KINDS = ['ticket', 'ref'];
const STEP_KINDS = ['intro', 'step', 'verify', 'ref'];
// Postgres jsonb cannot store U+0000, and control characters in titles break lists; bodies may keep tabs and newlines.
const BAD_TITLE = /[\u0000-\u001f\u007f]/;
const HAS_NUL = /\u0000/;

/** @returns {{ok: boolean, errors: string[], stats: {sprints: number, tickets: number, steps: number, bytes: number}}} up to 20 readable errors */
export function validatePack(pack) {
  const errors = [];
  const err = (m) => { if (errors.length < 20) errors.push(m); };
  const stats = { sprints: 0, tickets: 0, steps: 0, bytes: 0 };
  if (!pack || typeof pack !== 'object' || Array.isArray(pack)) return { ok: false, errors: ['The pack must be an object.'], stats };
  if (pack.schema !== 1) err(`schema must be 1 (got ${JSON.stringify(pack.schema)}).`);
  const str = (v, where, { min = 0, max = PACK_LIMITS.title, title = true } = {}) => {
    if (typeof v !== 'string') { err(`${where} must be text.`); return false; }
    if (v.length < min || v.length > max) { err(`${where} must be ${min === 0 ? 'at most' : `${min} to`} ${max} characters (got ${v.length}).`); return false; }
    if (HAS_NUL.test(v) || (title && BAD_TITLE.test(v))) { err(`${where} contains a control character.`); return false; }
    return true;
  };
  str(pack.title, 'title', { min: 1, max: 200 });
  if (pack.description != null) str(pack.description, 'description', { max: PACK_LIMITS.description, title: false });
  if (pack.lang != null && !(typeof pack.lang === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(pack.lang))) err('lang must look like "en" or "pt-BR".');
  if (!Array.isArray(pack.sprints) || !pack.sprints.length) { err('sprints must be a non-empty list.'); return { ok: false, errors, stats }; }
  if (!Array.isArray(pack.tickets)) { err('tickets must be a list.'); return { ok: false, errors, stats }; }
  if (pack.sprints.length > PACK_LIMITS.sprints) err(`at most ${PACK_LIMITS.sprints} sprints.`);
  if (pack.tickets.length > PACK_LIMITS.tickets) err(`at most ${PACK_LIMITS.tickets} tickets.`);
  const sprintIds = new Set();
  for (const [i, s] of pack.sprints.entries()) {
    const w = `sprints[${i}]`;
    if (!s || typeof s !== 'object') { err(`${w} must be an object.`); continue; }
    if (typeof s.id !== 'string' || !ID.test(s.id)) err(`${w}.id must be a short id (letters, digits, . _ -).`);
    else if (sprintIds.has(s.id)) err(`${w}.id "${s.id}" is used twice.`); else sprintIds.add(s.id);
    str(s.title, `${w}.title`, { min: 1 });
    if (s.goal != null) str(s.goal, `${w}.goal`, { max: 1000, title: false });
    if (s.head != null) str(s.head, `${w}.head`, { max: PACK_LIMITS.stepBody, title: false });
    if (s.file != null) str(s.file, `${w}.file`, { max: 200 });
    if (s.ord != null && !Number.isFinite(s.ord)) err(`${w}.ord must be a number.`);
  }
  const ticketIds = new Set();
  for (const [i, t] of pack.tickets.entries()) {
    const w = `tickets[${i}]`;
    if (!t || typeof t !== 'object') { err(`${w} must be an object.`); continue; }
    if (typeof t.id !== 'string' || !ID.test(t.id)) err(`${w}.id must be a short id (letters, digits, . _ -).`);
    else if (ticketIds.has(t.id)) err(`${w}.id "${t.id}" is used twice.`); else ticketIds.add(t.id);
    if (!sprintIds.has(t.sprint)) err(`${w}.sprint "${t.sprint}" is not one of the sprints.`);
    str(t.title, `${w}.title`, { min: 1 });
    if (t.kind != null && !TICKET_KINDS.includes(t.kind)) err(`${w}.kind must be one of ${TICKET_KINDS.join(', ')}.`);
    if (t.headingRaw != null) str(t.headingRaw, `${w}.headingRaw`, { max: 600 });
    if (t.summary != null) str(t.summary, `${w}.summary`, { max: 2000, title: false });
    if (t.estimateMin != null && !(Number.isInteger(t.estimateMin) && t.estimateMin >= 0 && t.estimateMin <= 100000)) err(`${w}.estimateMin must be a whole number of minutes.`);
    for (const f of ['labels', 'dependsOn']) if (t[f] != null && !(Array.isArray(t[f]) && t[f].length <= 50 && t[f].every((x) => typeof x === 'string' && x.length <= 100 && !BAD_TITLE.test(x)))) err(`${w}.${f} must be a short list of text.`);
    if (!Array.isArray(t.steps)) { err(`${w}.steps must be a list.`); continue; }
    const keys = new Set();
    for (const [j, st] of t.steps.entries()) {
      const sw = `${w}.steps[${j}]`;
      stats.steps++;
      if (!st || typeof st !== 'object') { err(`${sw} must be an object.`); continue; }
      if (typeof st.key !== 'string' || !ID.test(st.key)) err(`${sw}.key must be a short id (letters, digits, . _ -).`);
      else if (keys.has(st.key)) err(`${sw}.key "${st.key}" is used twice in ticket ${t.id}.`); else keys.add(st.key);
      str(st.title, `${sw}.title`, { min: 1 });
      str(st.body, `${sw}.body`, { max: PACK_LIMITS.stepBody, title: false });
      if (st.kind != null && !STEP_KINDS.includes(st.kind)) err(`${sw}.kind must be one of ${STEP_KINDS.join(', ')}.`);
      if (st.headingRaw != null) str(st.headingRaw, `${sw}.headingRaw`, { max: 600 });
      for (const f of ['lead', 'tail']) if (st[f] != null && !(Array.isArray(st[f]) && st[f].length <= 200 && st[f].every((x) => typeof x === 'string' && x.length <= 1000 && !HAS_NUL.test(x)))) err(`${sw}.${f} must be a short list of lines.`);
    }
  }
  for (const [i, t] of pack.tickets.entries()) for (const d of (t && Array.isArray(t.dependsOn) ? t.dependsOn : [])) if (!ticketIds.has(d)) err(`tickets[${i}].dependsOn "${d}" is not a ticket in this pack.`);
  stats.sprints = pack.sprints.length; stats.tickets = pack.tickets.length;
  if (stats.steps > PACK_LIMITS.steps) err(`at most ${PACK_LIMITS.steps} steps in one pack (got ${stats.steps}).`);
  try { stats.bytes = new TextEncoder().encode(JSON.stringify(pack)).length; } catch { err('The pack cannot be turned into JSON.'); }
  if (stats.bytes > PACK_LIMITS.bytes) err(`the pack is ${(stats.bytes / 1048576).toFixed(1)} MB; the limit is ${PACK_LIMITS.bytes / 1048576} MB.`);
  return { ok: errors.length === 0, errors, stats };
}

/** The same JSON text for the same content (keys sorted), so a hash of it identifies the content. */
export function canonicalJson(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
