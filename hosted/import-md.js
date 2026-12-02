// Deterministic markdown -> tutorial pack importer (no AI). Pure functions, no imports besides the pack validator, so the same file runs in the
// browser (preview before saving), on the server (re-check before storing) and in tests.
//
// A tutorial is sprints > tickets > steps. Free-form markdown only has headings, so we choose which heading level plays which part:
//   3+ heading levels in use:  level 1 = sprint, level 2 = ticket, level 3 = step (deeper headings stay inside the step text)
//   2 levels:                  level 1 = ticket, level 2 = step          (one sprint)
//   1 level:                   level 1 = ticket, its text is one step    (one sprint)
//   none:                      one ticket with one step                  (one sprint)
// A single "# Title" at the top is the tutorial's title, not a structure level. The person can override the choice (opts.structure).
// NOTHING is dropped: every non-blank line of the source ends up in a title or a step body (see lineCoverage); only "---" separators at the
// end of a step are trimmed. Ids are stable slugs ("S1-install-node"), so importing an edited document later matches the old steps.
import { validatePack, PACK_LIMITS } from './pack.js';

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const VERIFY_RE = /^(?:✅\s*)?Verify\b/i;

/** Line endings and a byte-order mark are normalised, so the same document always gives the same pack. */
export const normalise = (text) => String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');

/** Every ATX heading ("## Title") outside code fences: [{ i: line number, level: 1..6, text }]. Fence-length aware, so ````markdown blocks are safe. */
export function scanHeadings(lines) {
  const out = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = FENCE.exec(line);
    if (fence) { if (m && m[1][0] === fence.ch && m[1].length >= fence.len && m[2].trim() === '') fence = null; continue; }
    if (m) { fence = { ch: m[1][0], len: m[1].length }; continue; }
    const h = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*$/.exec(line);
    if (h) out.push({ i, level: h[1].length, text: h[2].replace(/[ \t]+#+[ \t]*$/, '').replace(/^#+$/, '') });
  }
  return out;
}

/** A heading as plain text for a title: links, emphasis and code marks removed, control characters removed, at most 300 characters. */
export function cleanTitle(s, fallback = 'Untitled') {
  let t = String(s ?? '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]*>/g, '')
    .replace(/(\*\*|__|\*|~~|`)/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > PACK_LIMITS.title) t = t.slice(0, PACK_LIMITS.title - 1).trimEnd() + '…';
  return t || fallback;
}

/** ASCII id piece from a title ("Install Node 18" -> "install-node-18"); '' when the title has no Latin letters or digits. */
export function slug(s) {
  return String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
}

/** Which heading level is sprint / ticket / step. 0 = not used. `title` = the single leading "# Title" if there is one (it is then not a level). */
export function detectStructure(heads) {
  const h1 = heads.filter((h) => h.level === 1);
  const title = h1.length === 1 && heads[0].level === 1 ? heads[0] : null;
  const levels = [...new Set(heads.filter((h) => h !== title).map((h) => h.level))].sort((a, b) => a - b);
  const s = { sprint: 0, ticket: 0, step: 0, titleLine: title ? title.i : -1 };
  if (levels.length >= 3) [s.sprint, s.ticket, s.step] = levels;
  else if (levels.length === 2) [s.ticket, s.step] = levels;
  else if (levels.length === 1) [s.ticket] = levels;
  return s;
}

const body = (lines) => {
  let a = 0, b = lines.length;
  while (a < b && lines[a].trim() === '') a++;
  while (b > a && (lines[b - 1].trim() === '' || /^ {0,3}(-{3,}|\*{3,}|_{3,})[ \t]*$/.test(lines[b - 1]))) b--;
  return lines.slice(a, b).join('\n');
};

const uniq = (used, base) => { let k = base, n = 2; while (used.has(k)) k = `${base}-${n++}`; used.add(k); return k; };

/**
 * @param {string} text markdown
 * @param {{title?: string, description?: string, lang?: string, structure?: {sprint?: number, ticket?: number, step?: number}}} [opts]
 * @returns {{pack: object, report: object}} report: { structure, levels, counts, warnings[{code,message}], confidence 0..1, ok, errors[], stats }
 */
export function importMarkdown(text, opts = {}) {
  const src = normalise(text);
  const lines = src.split('\n');
  const heads = scanHeadings(lines);
  const auto = detectStructure(heads);
  const o = opts.structure || {};
  const st = { sprint: o.sprint ?? auto.sprint, ticket: o.ticket ?? auto.ticket, step: o.step ?? auto.step };
  const warnings = [];
  const warn = (code, message) => warnings.push({ code, message });
  // the structure must go from shallow to deep (sprint < ticket < step; 0 = not used) and a step needs a ticket
  const levels = [st.sprint, st.ticket, st.step].filter(Boolean);
  if (levels.some((l, i) => i > 0 && l <= levels[i - 1]) || (!st.ticket && (st.sprint || st.step))) {
    warn('bad-structure', 'The chosen heading levels must go from shallow to deep (sprint, then ticket, then step). The automatic choice was used instead.');
    Object.assign(st, { sprint: auto.sprint, ticket: auto.ticket, step: auto.step });
  }
  const titleHead = heads.find((h) => h.i === auto.titleLine);
  const docTitle = cleanTitle(opts.title || titleHead?.text || lines.find((l) => l.trim()) || '', 'Imported tutorial');
  const kindOfLevel = (l) => (l === st.sprint ? 'sprint' : l === st.ticket ? 'ticket' : l === st.step ? 'step' : null);
  const byLine = new Map(heads.filter((h) => h.i !== auto.titleLine && kindOfLevel(h.level)).map((h) => [h.i, h]));

  // ---- diagnostics on the source ----
  if (!heads.length) warn('no-headings', 'The document has no headings, so it became one ticket with one step. Add headings (## Title) or use the AI import (coming) to split it.');
  const shown = [...new Set(heads.map((h) => h.level))].sort((a, b) => a - b);
  if (shown.some((l, i) => i > 0 && l - shown[i - 1] > 1)) warn('headings-skipped', `Heading levels jump (levels used: ${shown.join(', ')}). Check that the structure is what you meant.`);
  if (lines.some((l, i) => /^ {0,3}=+[ \t]*$/.test(l) && i > 0 && lines[i - 1].trim() && !/^ {0,3}[-*+] /.test(lines[i - 1]))) warn('setext', 'Some headings are underlined with === lines. Only "# Heading" style headings are recognised.');
  if (lines.filter((l) => FENCE.test(l)).length % 2 === 1) warn('open-fence', 'A code block is opened with ``` but never closed; everything after it is treated as code.');

  // ---- walk the document: every line goes to the sprint intro, a ticket intro, a step, or the preface ----
  const sprints = [], tickets = [];
  const ticketIds = new Set();
  let sprint = null, ticket = null, step = null, preface = [];
  const newSprint = (title) => { sprint = { id: String(sprints.length + 1), title, ord: sprints.length + 1, _intro: [] }; sprints.push(sprint); ticket = step = null; };
  const newTicket = (title, headingRaw, kind) => {
    if (!sprint) newSprint(st.sprint ? 'Start' : docTitle);
    const id = uniq(ticketIds, `S${sprint.id}-${slug(title) || (kind === 'ref' ? 'overview' : 'section')}`.slice(0, 64));
    ticket = { id, sprint: sprint.id, title, kind, headingRaw, steps: [], _intro: [], _keys: new Set() };
    tickets.push(ticket); step = null;
  };
  const newStep = (title, headingRaw) => {
    const verify = VERIFY_RE.test(title);
    step = { key: uniq(ticket._keys, (verify ? 'verify' : slug(title)) || 'step'), title, kind: ticket.kind === 'ref' ? 'ref' : verify ? 'verify' : 'step', headingRaw, _lines: [] };
    ticket.steps.push(step);
  };
  for (let i = 0; i < lines.length; i++) {
    if (i === auto.titleLine) continue;
    const h = byLine.get(i);
    if (!h) { (step ? step._lines : ticket ? ticket._intro : sprint ? sprint._intro : preface).push(lines[i]); continue; }
    const title = cleanTitle(h.text), kind = kindOfLevel(h.level);
    if (kind === 'sprint') { newSprint(title); sprint.headingRaw = lines[i]; }
    else if (kind === 'ticket') newTicket(title, lines[i], 'ticket');
    else { if (!ticket) newTicket('Overview', undefined, 'ref'); newStep(title, lines[i]); }
  }

  // ---- finish: text before the first ticket of a sprint (or the document) becomes a reading-only "Overview" ticket ----
  const refs = [];
  const pre = body(preface);
  if (pre) {
    if (!sprints.length) newSprint(docTitle);
    refs.push({ sprint: sprints[0].id, title: 'Introduction', text: pre });
    warn('preface', 'Text before the first heading was kept as a reading-only "Introduction".');
  }
  for (const sp of sprints) { const b = body(sp._intro); if (b) refs.push({ sprint: sp.id, title: 'Overview', text: b }); }
  for (const r of refs) {
    const id = uniq(ticketIds, `S${r.sprint}-${slug(r.title)}`);
    tickets.push({ id, sprint: r.sprint, title: r.title, kind: 'ref', steps: [{ key: 'intro', title: 'Overview', kind: 'ref', body: r.text }], _first: true, _keys: new Set(), _intro: [] });
  }
  if (!sprints.length) newSprint(docTitle);
  if (!tickets.length) { // no headings at all: the whole text is one ticket
    newTicket(docTitle, undefined, 'ticket');
    ticket._intro = lines.filter((_, i) => i !== auto.titleLine);
  }
  for (const t of tickets) {
    if (t._first) continue;
    const intro = body(t._intro);
    for (const x of t.steps) { x.body = body(x._lines); }
    if (!t.steps.length) {
      t.steps.push({ key: 'intro', title: 'Overview', kind: t.kind === 'ref' ? 'ref' : 'step', body: intro });
      if (!intro) warn('empty-ticket', `"${t.title}" has no text.`);
    } else {
      if (intro) t.steps.unshift({ key: 'intro', title: 'Overview', kind: t.kind === 'ref' ? 'ref' : 'intro', body: intro });
      if (t.steps.every((x) => !x.body.trim())) warn('empty-ticket', `"${t.title}" has headings but no text under them.`);
    }
  }
  const ordered = [];
  for (const sp of sprints) {
    const mine = tickets.filter((t) => t.sprint === sp.id);
    for (const t of [...mine.filter((t) => t._first), ...mine.filter((t) => !t._first)]) ordered.push(t);
  }
  const perSprint = new Map();
  for (const t of ordered) {
    t.ord = perSprint.get(t.sprint) || 0; perSprint.set(t.sprint, t.ord + 1);
    t.steps.forEach((x, j) => { x.ord = j; if (x.body.length > 20000) warn('long-step', `"${x.title}" is very long (${x.body.length} characters). Consider splitting it with headings.`); });
    for (const k of Object.keys(t)) if (t[k] === undefined || k.startsWith('_')) delete t[k];
    for (const x of t.steps) for (const k of Object.keys(x)) if (x[k] === undefined || k.startsWith('_')) delete x[k];
  }
  for (const sp of sprints) for (const k of Object.keys(sp)) if (sp[k] === undefined || k.startsWith('_') || k === 'headingRaw') delete sp[k];
  if (ordered.length > 1 && new Set(ordered.filter((t) => t.kind === 'ticket').map((t) => t.title)).size < ordered.filter((t) => t.kind === 'ticket').length) warn('duplicate-title', 'Some tickets have the same title (they get different ids, but you may want to rename them).');

  const pack = { schema: 1, title: docTitle, description: cleanTitle(opts.description || '', '').slice(0, PACK_LIMITS.description), lang: opts.lang || 'en', sprints, tickets: ordered };
  if (!pack.description) delete pack.description;
  const v = validatePack(pack);
  const lost = lineCoverage(src, pack, auto.titleLine >= 0 ? lines[auto.titleLine] : null);
  if (lost.length) warn('lines-missing', `${lost.length} line(s) of the source could not be placed (first: "${lost[0].slice(0, 60)}"). This is a bug; please report it.`);

  // how sure we are that the structure is what the author meant
  let confidence = heads.length ? 0.95 : 0.2;
  const pen = { 'headings-skipped': 0.1, setext: 0.25, 'empty-ticket': 0.05, 'long-step': 0.05, preface: 0.05, 'duplicate-title': 0.03, 'open-fence': 0.2, 'bad-structure': 0.1, 'lines-missing': 0.5 };
  for (const w of warnings) confidence -= pen[w.code] || 0;
  if (heads.length && byLine.size < 2) confidence -= 0.2;
  confidence = Math.max(0.05, Math.min(1, Math.round(confidence * 100) / 100));
  const nRef = ordered.filter((t) => t.kind === 'ref').length;
  return {
    pack,
    report: {
      structure: { sprint: st.sprint, ticket: st.ticket, step: st.step, auto: { sprint: auto.sprint, ticket: auto.ticket, step: auto.step }, title: !!titleHead },
      levels: shown.map((l) => ({ level: l, count: heads.filter((h) => h.level === l).length })),
      counts: { sprints: sprints.length, tickets: ordered.length - nRef, refs: nRef, steps: ordered.reduce((n, t) => n + t.steps.length, 0) },
      warnings, confidence, ok: v.ok && !lost.length, errors: v.errors, stats: v.stats,
    },
  };
}

/** Source lines (trimmed, non-blank, not a lone separator) that appear nowhere in the pack's titles and bodies: must be empty for a lossless import. */
export function lineCoverage(text, pack, titleLine = null) {
  const have = new Map();
  const put = (s) => { for (const l of String(s ?? '').split('\n')) { const k = l.trim(); if (k) have.set(k, (have.get(k) || 0) + 1); } };
  put(pack.title);
  for (const t of pack.tickets) { put(t.headingRaw); put(t.title); for (const s of t.steps) { put(s.headingRaw); put(s.body); } }
  for (const sp of pack.sprints) put(sp.title);
  const lost = [];
  const lines = normalise(text).split('\n');
  for (const raw of lines) {
    const k = raw.trim();
    if (!k || /^(-{3,}|\*{3,}|_{3,})$/.test(k)) continue;
    if (titleLine && raw === titleLine) continue;
    const n = have.get(k) || 0;
    if (n > 0) have.set(k, n - 1);
    else if (!/^#{1,6}[ \t]/.test(k)) lost.push(k);                      // plain text must be kept
    else if (!have.has(k.replace(/^#{1,6}[ \t]+/, '').replace(/[ \t]+#+$/, '').trim())) lost.push(k); // a heading is kept as a title (possibly cleaned)
  }
  return lost;
}
