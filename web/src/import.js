// Create a tutorial from markdown: paste or pick a file, see what the importer made of it, fix it up, then save. Nothing is stored before "Create".
// The review editor works on a list of small edits (hosted/pack-edit.js) replayed on top of a fresh import: "Undo" drops the last one,
// and changing the document or the heading levels starts over, because the old edits would no longer point at the same things.
import { h } from './dom.js';
import { S } from './state.js';
import { api } from './api.js';
import { importMarkdown } from '../../hosted/import-md.js';
import { applyEdit, applyEdits } from '../../hosted/pack-edit.js';
import { validatePack } from '../../hosted/pack.js';
import { ensureMd, renderMarkdown } from './md.js';
import { initTutorials, openTutorial } from './tutorials.js';
import { TEMPLATES } from './templates.js';
import { aiPanel } from './import-ai.js';
import { filesPanel } from './import-files.js';
import { mergePacks } from '../../hosted/pack-merge.js';
import { takeHandedOver } from './drop.js';
import { exampleFiles, exampleFilesV2, EXAMPLE_FILES, MESSY_NOTES } from './example.js';
import { makeZip } from './zip.js';
import { mapView } from './map.js';
import { matchPacks } from '../../hosted/pack-diff.js';
import { packToFiles } from '../../hosted/pack-md.js';

const MAX_BYTES = 1_000_000; // a document this large is far beyond what a pack can hold (4 MB, 3000 steps); refuse early with a clear message
const PAGE = 100; // tickets shown per sprint before "Show more"
const LEVELS = [['auto', 'Automatic'], ['0', 'Not used'], ['1', 'Heading 1  #'], ['2', 'Heading 2  ##'], ['3', 'Heading 3  ###'], ['4', 'Heading 4  ####'], ['5', 'Heading 5  #####'], ['6', 'Heading 6  ######']];

const sureness = (c) => (c >= 0.8 ? ['good', 'Looks well structured'] : c >= 0.5 ? ['mid', 'Check the structure below'] : ['low', 'The structure is a guess: check it, or add headings']);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export async function importView(root, updateSlug) {
  // Update mode (#/import/<slug>): the same screen, but the result is matched to a tutorial I already have and saved as its next version.
  const up = { tut: null, old: null, version: 0, m: null };
  if (updateSlug) {
    const t = (S.library || []).find((x) => x.slug === updateSlug);
    const back = h('a', { class: 'btn', href: '#/library' }, 'Back to Tutorials');
    if (!t || !t.owned || t.builtin) { root.replaceChildren(h('div', { class: 'pad' }, h('h1', {}, 'Update a tutorial'), h('p', { class: 'muted' }, 'You can only update tutorials you created yourself.'), back)); return; }
    try { const got = await api.getPack(t.id); Object.assign(up, { tut: t, old: got.pack, version: got.version }); }
    catch (e) { root.replaceChildren(h('div', { class: 'pad' }, h('h1', {}, 'Update ' + t.title), h('p', { class: 'imp-err' }, e.network ? 'You are offline. Connect to the internet to update a tutorial.' : e.message), back)); return; }
  }
  let text = '', busy = false, timer = null, last = null, notice = '';
  let edits = [];
  const open = new Set(), shown = new Map(); // which sprints/tickets are expanded, how many tickets of a sprint are listed
  let textEditing = null; // "ticketId|stepKey" while a step's text is being edited
  let aiRes = null; // {pack, report} when the AI structured the current text; replaces the automatic import until "Back to automatic"
  const sel = { sprint: 'auto', ticket: 'auto', step: 'auto' };
  const title = h('input', { type: 'text', placeholder: 'Title (taken from the document)', class: 'imp-title', spellcheck: false });
  if (up.old) title.value = up.old.title;
  const area = h('textarea', { class: 'imp-text', rows: 12, placeholder: 'Paste your markdown here…', spellcheck: false });
  const file = h('input', { type: 'file', accept: '.md,.markdown,.txt,text/markdown,text/plain' });
  const status = h('p', { class: 'muted small' });
  const out = h('div', { class: 'imp-out' });
  const urlInp = h('input', { type: 'url', class: 'imp-url', placeholder: 'https://github.com/owner/repo/blob/main/tutorial.md', spellcheck: false, autocomplete: 'off', 'aria-label': 'Web address of a markdown file' });
  const urlBtn = h('button', { class: 'btn', type: 'button', onClick: fetchUrl }, 'Fetch');
  const tplSel = h('select', { class: 'imp-tpl', 'aria-label': 'Start from a sample or template', onChange: useTemplate },
    h('option', { value: '' }, 'Start from a sample or template…'), TEMPLATES.map((t) => h('option', { value: t.id }, t.label)));
  const fp = filesPanel({ onChange: () => { startOver(); run(); } });
  const joined = () => fp.files.map((f) => f.text.replace(/\s+$/, '')).join('\n\n');
  const docText = () => (fp.files.length ? joined() : text);
  const hasDoc = () => !!docText().trim();
  const ai = aiPanel({ getText: () => docText(), getTitle: () => title.value.trim(),
    onResult: (r) => { aiRes = r; edits = []; open.clear(); shown.clear(); textEditing = null; notice = ''; render(); },
    onReset: () => { aiRes = null; edits = []; open.clear(); shown.clear(); notice = ''; render(); } });
  const CREATE = updateSlug ? 'Update tutorial' : 'Create tutorial';
  const create = h('button', { class: 'btn primary', type: 'button', disabled: true, onClick: save }, CREATE);
  const levelSel = (key, label) => h('label', { class: 'imp-sel' }, h('span', {}, label),
    h('select', { onChange: (e) => { if (aiRes) { notice = 'Heading levels do not apply to a structure made by the AI. Press "Back to automatic structure" first.'; render(); return; } sel[key] = e.target.value; startOver(); run(); } }, LEVELS.map(([v, t]) => h('option', { value: v }, t))));

  const opts = () => {
    const structure = {};
    for (const k of ['sprint', 'ticket', 'step']) if (sel[k] !== 'auto') structure[k] = Number(sel[k]);
    return { title: title.value.trim() || undefined, structure };
  };
  /** The importer's result with all edits applied and the report recomputed for what will really be saved. */
  function build() {
    const r = aiRes ? aiBase() : fp.files.length ? filesBase() : importMarkdown(text, opts());
    if (!r.pack) return r;
    const a = applyEdits(r.pack, edits);
    if (a.dropped) edits = a.edits;
    if (!edits.length) return r;
    const v = validatePack(a.pack);
    const pack = a.pack;
    const refs = pack.tickets.filter((t) => t.kind === 'ref').length;
    return { ...r, pack, report: { ...r.report, ok: v.ok, errors: v.errors, counts: { sprints: pack.sprints.length, tickets: pack.tickets.length - refs, refs, steps: v.stats.steps } } };
  }
  /** Several files: each one is imported on its own and the results follow each other (or, in "long document" mode, one import of all of them). */
  function filesBase() {
    if (fp.mode === 'long') { const r = importMarkdown(joined(), opts()); fp.setInfo([]); return r; }
    const each = fp.files.map((f) => ({ f, r: importMarkdown(f.text, { structure: opts().structure }) }));
    const bad = each.filter((x) => !x.r.pack);
    if (bad.length) return { pack: null, report: { ok: false, errors: bad.map((x) => `${x.f.path}: ${x.r.report?.errors?.[0] || 'could not be read'}`), warnings: [] } };
    const merged = mergePacks(each.map((x) => ({ name: x.f.path, pack: x.r.pack })), { title: title.value.trim() || fp.folder, lang: each[0]?.r.pack.lang || 'en' });
    const v = validatePack(merged.pack);
    const refs = merged.pack.tickets.filter((t) => t.kind === 'ref').length;
    const warnings = each.flatMap((x) => x.r.report.warnings.map((w) => ({ ...w, message: `${x.f.path}: ${w.message}` })));
    fp.setInfo(each.map((x, i) => ({ ok: x.r.report.ok, confidence: x.r.report.confidence, sprints: merged.files[i].sprints.length, tickets: x.r.report.counts.tickets, steps: x.r.report.counts.steps })));
    const conf = Math.min(...each.map((x) => x.r.report.confidence));
    return { pack: merged.pack, report: { structure: each[0].r.report.structure, levels: [], counts: { sprints: merged.pack.sprints.length, tickets: merged.pack.tickets.length - refs, refs, steps: v.stats.steps }, warnings, confidence: conf, ok: v.ok && each.every((x) => x.r.report.ok), errors: v.ok ? each.flatMap((x) => x.r.report.errors.map((e) => `${x.f.path}: ${e}`)) : v.errors, stats: v.stats, files: true } };
  }
  function aiBase() {
    const a = aiRes.report;
    const pack = structuredClone(aiRes.pack);
    if (title.value.trim()) pack.title = title.value.trim().slice(0, 200); // the title box wins over the AI's guess, as with the automatic import
    return { pack, report: { structure: { sprint: 0, ticket: 0, step: 0, auto: {}, title: false }, levels: [], counts: a.counts, warnings: a.warnings, confidence: 0.6, ok: a.ok, errors: a.errors, stats: a.stats, ai: true } };
  }
  function startOver() {
    aiRes = null; ai.reset();
    if (edits.length) notice = 'Your edits were cleared because the document or the heading levels changed.';
    edits = []; open.clear(); shown.clear(); textEditing = null;
  }
  function run() { clearTimeout(timer); timer = setTimeout(render, 250); }
  function change(e) {
    try { applyEdit(last.pack, e); } catch (err) { notice = err.message; render(); return; }
    notice = ''; edits.push(e); render();
  }
  const ib = (label, tip, fn, cls = '') => h('button', { type: 'button', class: 'imp-ib ' + cls, title: tip, 'aria-label': tip, onClick: (ev) => { ev.preventDefault(); ev.stopPropagation(); fn(); } }, label);
  /** A title that turns into a text box when you press the pencil. */
  function titled(tag, current, commit, cls = '') {
    const el = h(tag, { class: cls }, current);
    const pencil = ib('✎', 'Rename', () => {
      const inp = h('input', { type: 'text', class: 'imp-rename', value: current, maxlength: 300 });
      let done = false;
      const finish = (ok) => { if (done) return; done = true; if (ok && inp.value.trim() && inp.value.trim() !== current) commit(inp.value); else render(); };
      inp.addEventListener('keyup', (ev) => ev.stopPropagation()); // space must not fold the summary it sits in
      inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); else if (ev.key === 'Escape') finish(false); });
      inp.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); });
      inp.addEventListener('blur', () => finish(true));
      el.replaceChildren(inp); inp.focus(); inp.select();
    });
    return [el, pencil];
  }
  const toggler = (set, id) => (ev) => { const now = ev.target.open, was = set.has(id); if (now === was) return; if (now) set.add(id); else set.delete(id); if (now) render(); }; // only real changes: a details created open also fires "toggle"

  function stepRow(t, st) {
    const key = t.id + '|' + st.key;
    const row = h('li', { class: 'imp-step', dataset: { step: st.key } },
      ...titled('span', st.title, (v) => change({ op: 'rename', kind: 'step', id: t.id, key: st.key, title: v }), 'imp-name'),
      h('span', { class: 'muted' }, ` · ${st.kind === 'verify' ? 'check · ' : ''}${st.body.length} characters`),
      ib('✎ text', 'Edit the text of this step', () => { textEditing = textEditing === key ? null : key; render(); }, 'wide'),
      ib('↑', 'Move step up', () => change({ op: 'move', kind: 'step', id: t.id, key: st.key, dir: -1 })),
      ib('↓', 'Move step down', () => change({ op: 'move', kind: 'step', id: t.id, key: st.key, dir: 1 })),
      ib('✕', 'Delete step', () => change({ op: 'delete', kind: 'step', id: t.id, key: st.key })));
    if (textEditing !== key) return row;
    const ta = h('textarea', { class: 'imp-text imp-body', rows: 8, spellcheck: false }); ta.value = st.body;
    const prev = h('div', { class: 'imp-prev md' });
    const paint = async () => { await ensureMd(); prev.innerHTML = renderMarkdown(ta.value); }; // the same safe renderer the tutorial pages use
    let pt = null; ta.addEventListener('input', () => { clearTimeout(pt); pt = setTimeout(paint, 200); });
    paint();
    row.append(h('div', { class: 'imp-edit' }, ta, h('div', {}, h('div', { class: 'muted small' }, 'Preview'), prev),
      h('div', { class: 'imp-actions' },
        h('button', { class: 'btn primary', type: 'button', onClick: () => { textEditing = null; if (ta.value !== st.body) change({ op: 'body', id: t.id, key: st.key, body: ta.value }); else render(); } }, 'Apply text'),
        h('button', { class: 'btn', type: 'button', onClick: () => { textEditing = null; render(); } }, 'Cancel'))));
    return row;
  }
  function ticketRow(t) {
    const li = h('li', { class: 'imp-ticket', dataset: { ticket: t.id } });
    const d = h('details', { open: open.has(t.id) || undefined });
    d.addEventListener('toggle', toggler(open, t.id));
    d.append(h('summary', {}, ...titled('strong', t.title, (v) => change({ op: 'rename', kind: 'ticket', id: t.id, title: v }), 'imp-name'),
      h('span', { class: 'muted' }, ` · ${plural(t.steps.length, 'step')}${t.kind === 'ref' ? ' · reading only' : ''}`),
      ib(t.kind === 'ref' ? 'make a ticket' : 'reading only', t.kind === 'ref' ? 'Make this a ticket you can tick off' : 'Make this reading only (nothing to tick off)', () => change({ op: 'kind', id: t.id }), 'wide'),
      ib('merge ↑', 'Merge into the ticket above', () => change({ op: 'merge', id: t.id }), 'wide'),
      ib('↑', 'Move ticket up', () => change({ op: 'move', kind: 'ticket', id: t.id, dir: -1 })),
      ib('↓', 'Move ticket down', () => change({ op: 'move', kind: 'ticket', id: t.id, dir: 1 })),
      ib('✕', 'Delete ticket', () => change({ op: 'delete', kind: 'ticket', id: t.id }))));
    if (open.has(t.id)) d.append(h('ul', { class: 'imp-steps' }, t.steps.map((st) => stepRow(t, st))));
    li.append(d);
    return li;
  }
  function sprintBlock(pack, sp) {
    const ts = pack.tickets.filter((t) => t.sprint === sp.id);
    const lim = shown.get(sp.id) || PAGE;
    const d = h('details', { class: 'imp-sprint', dataset: { sprint: sp.id }, open: open.has('s' + sp.id) || pack.sprints.length === 1 || undefined });
    d.addEventListener('toggle', toggler(open, 's' + sp.id));
    d.append(h('summary', {}, ...titled('strong', sp.title, (v) => change({ op: 'rename', kind: 'sprint', id: sp.id, title: v }), 'imp-name'),
      h('span', { class: 'muted' }, ` · ${plural(ts.length, 'ticket')}`),
      ib('↑', 'Move sprint up', () => change({ op: 'move', kind: 'sprint', id: sp.id, dir: -1 })),
      ib('↓', 'Move sprint down', () => change({ op: 'move', kind: 'sprint', id: sp.id, dir: 1 })),
      ib('✕', 'Delete sprint and its tickets', () => change({ op: 'delete', kind: 'sprint', id: sp.id }))),
      h('ul', {}, ts.slice(0, lim).map(ticketRow),
        ts.length > lim ? h('li', {}, h('button', { class: 'btn', type: 'button', onClick: () => { shown.set(sp.id, lim + PAGE); render(); } }, `Show ${Math.min(PAGE, ts.length - lim)} more (${ts.length - lim} hidden)`)) : null));
    return d;
  }
  let viewMode = 'outline', picked = null; // outline | map; the box or sprint chosen on the map
  /** Panel under the map: what was clicked, with the same edits as the outline. */
  function mapDetails(pack) {
    if (!picked) return h('div', { class: 'map-details muted small' }, 'Click a box (a ticket) or a sprint name on the map to rename, move, merge or delete it.');
    const sp = picked.kind === 'sprint' ? pack.sprints.find((x) => x.id === picked.id) : null;
    const t = picked.kind === 'ticket' ? pack.tickets.find((x) => x.id === picked.id) : null;
    if (!sp && !t) { picked = null; return mapDetails(pack); }
    const name = h('input', { class: 'text-input', type: 'text', value: (sp || t).title, 'aria-label': 'Name', maxLength: 200 });
    const rename = () => { const v = name.value.trim(); if (v && v !== (sp || t).title) change({ op: 'rename', kind: picked.kind, id: picked.id, title: v }); };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') rename(); });
    if (sp) {
      const n = pack.tickets.filter((x) => x.sprint === sp.id).length;
      return h('div', { class: 'map-details', dataset: { details: 'sprint' } }, h('strong', {}, `Sprint ${sp.id}`), h('span', { class: 'muted small' }, plural(n, 'ticket')),
        h('div', { class: 'row' }, name, h('button', { class: 'btn', type: 'button', onClick: rename }, 'Rename')),
        h('div', { class: 'row' }, ib('← earlier', 'Move this sprint earlier', () => change({ op: 'move', kind: 'sprint', id: sp.id, dir: -1 }), 'wide'), ib('later →', 'Move this sprint later', () => change({ op: 'move', kind: 'sprint', id: sp.id, dir: 1 }), 'wide'),
          ib('delete sprint', 'Delete this sprint and its tickets', () => { if (window.confirm(`Delete "${sp.title}" and its ${plural(n, 'ticket')}?`)) { picked = null; change({ op: 'delete', kind: 'sprint', id: sp.id }); } }, 'wide')));
    }
    const needs = (t.dependsOn || []).map((id) => pack.tickets.find((x) => x.id === id)?.title).filter(Boolean);
    return h('div', { class: 'map-details', dataset: { details: 'ticket' } }, h('strong', {}, t.title), h('span', { class: 'muted small' }, `${plural(t.steps.length, 'step')}${t.kind === 'ref' ? ' · reading only' : ''}${needs.length ? ' · needs first: ' + needs.join(', ') : ''}`),
      h('div', { class: 'row' }, name, h('button', { class: 'btn', type: 'button', onClick: rename }, 'Rename')),
      h('div', { class: 'row' }, ib('↑ earlier', 'Move this ticket earlier', () => change({ op: 'move', kind: 'ticket', id: t.id, dir: -1 }), 'wide'), ib('↓ later', 'Move this ticket later', () => change({ op: 'move', kind: 'ticket', id: t.id, dir: 1 }), 'wide'),
        ib(t.kind === 'ref' ? 'make a ticket' : 'reading only', 'Switch between a ticket you tick off and reading only', () => change({ op: 'kind', id: t.id }), 'wide'),
        ib('merge ↑', 'Merge into the ticket above', () => change({ op: 'merge', id: t.id }), 'wide'),
        ib('delete', 'Delete this ticket', () => { picked = null; change({ op: 'delete', kind: 'ticket', id: t.id }); }, 'wide'),
        ib('edit steps…', 'Open this ticket in the outline to edit its steps', () => { viewMode = 'outline'; open.add('s' + t.sprint); open.add(t.id); render(); }, 'wide')));
  }
  function render() {
    last = null; create.disabled = true;
    const keepScroll = out.querySelector('.imp-tree')?.scrollTop || 0;
    if (!hasDoc()) { out.replaceChildren(h('p', { class: 'muted' }, 'Add some files, or paste markdown, to see how it would become a tutorial.')); return; }
    if (!fp.files.length && text.length > MAX_BYTES) { out.replaceChildren(h('p', { class: 'imp-err' }, 'This document is larger than 1 MB. Split it into several tutorials first.')); return; }
    let r;
    try { r = build(); } catch (e) { out.replaceChildren(h('p', { class: 'imp-err' }, 'Could not read this document: ' + e.message)); return; }
    last = r;
    const { report, pack } = r;
    const [cls, label] = report.ai ? ['mid', 'Structured by the AI: check it'] : sureness(report.confidence);
    const c = report.counts;
    const st = report.structure;
    const lv = (n) => (n ? `heading ${n}` : 'not used');
    const tree = viewMode === 'map'
      ? h('div', { class: 'imp-map' }, mapView(pack, { marks: up.m?.diff.markNew || null, selected: picked, onSelect: (kind, id) => { picked = { kind, id }; render(); } }), mapDetails(pack))
      : h('div', { class: 'imp-tree' }, pack.sprints.map((sp) => sprintBlock(pack, sp)));
    up.m = up.old && report.ok ? matchPacks(up.old, pack) : null;
    const views = h('div', { class: 'imp-views', role: 'group', 'aria-label': 'How to look at the result' },
      ['outline', 'map'].map((v) => h('button', { type: 'button', class: 'btn', dataset: { view: v }, 'aria-pressed': String(viewMode === v), onClick: () => { viewMode = v; render(); } }, v === 'map' ? 'Map' : 'Outline')));
    out.replaceChildren(
      h('div', { class: 'imp-head' }, h('span', { class: 'imp-conf ' + cls }, label), h('span', { class: 'muted' }, `${plural(c.sprints, 'sprint')} · ${plural(c.tickets, 'ticket')}${c.refs ? ` (+${c.refs} reading only)` : ''} · ${plural(c.steps, 'step')}`)),
      h('p', { class: 'muted small' }, report.ai ? 'The AI chose the sprints, tickets and steps; the text is copied exactly from your document.' : report.files ? 'Each file was read on its own and the results follow each other in the order of the list.' : `Sprints = ${lv(st.sprint)}, tickets = ${lv(st.ticket)}, steps = ${lv(st.step)}${st.title ? '; the first # heading is the title' : ''}.`),
      notice ? h('p', { class: 'imp-warn small', role: 'status' }, notice) : null,
      report.errors.length ? h('ul', { class: 'imp-err' }, report.errors.slice(0, 5).map((e) => h('li', {}, e))) : null,
      report.warnings.length && !edits.length ? h('ul', { class: 'imp-warn' }, report.warnings.map((w) => h('li', {}, w.message))) : null,
      h('div', { class: 'imp-bar' }, h('span', { class: 'muted small' }, edits.length ? `${plural(edits.length, 'edit')} so far` : 'Open a sprint or ticket to rename, reorder, merge, delete or edit text before you create it.'),
        edits.length ? h('button', { class: 'btn', type: 'button', onClick: () => { edits.pop(); notice = ''; render(); } }, 'Undo last edit') : null,
        edits.length ? h('button', { class: 'btn', type: 'button', onClick: () => { edits = []; notice = ''; render(); } }, 'Undo all') : null),
      up.m ? diffPanel(up.m.diff) : null, views, tree);
    const tr = out.querySelector('.imp-tree'); if (tr) tr.scrollTop = keepScroll;
    if (!title.value.trim()) title.placeholder = pack.title;
    create.disabled = !report.ok || busy || !!(up.m && up.m.diff.same && (title.value.trim() || up.old.title) === up.old.title);
  }
  /** What will change compared with the saved tutorial. */
  function diffPanel(d) {
    const n = d.tickets, s = d.sprints, st = d.steps, v = up.version;
    if (d.same) return h('div', { class: 'imp-diff', dataset: { diff: 'same' } }, h('strong', {}, `No changes compared with version ${v}.`), h('span', { class: 'muted small' }, 'Edit a file or add one to see what an update would change.'));
    const chip = (k, label, count) => (count ? h('span', { class: 'imp-chip ' + k }, `${label} ${count}`) : null);
    const list = (title, items) => (items.length ? h('details', {}, h('summary', {}, `${title} (${items.length})`), h('ul', { class: 'small' }, items.slice(0, 40).map((x) => h('li', {}, x)))) : null);
    return h('div', { class: 'imp-diff', dataset: { diff: 'changes' } },
      h('strong', {}, `What will change: version ${v} → ${v + 1}`),
      h('div', { class: 'imp-chips' }, chip('good', '＋ tickets', n.added.length), chip('mid', '✎ changed', n.changed.length), chip('mid', '✎ renamed', n.renamed.length), chip('mid', '⇄ moved', n.moved.length), chip('low', '− removed', n.removed.length),
        chip('good', '＋ sprints', s.added.length), chip('low', '− sprints', s.removed.length), chip('mid', 'steps +/−/✎', `${st.added}/${st.removed}/${st.changed}`)),
      h('p', { class: 'muted small' }, 'What you already ticked or noted stays where the ticket and step are matched by name. Parts that are removed stop counting; they are kept, so they come back if you bring them back.'),
      list('Removed tickets', n.removed.map((x) => `${x.title} (${plural(x.steps, 'step')})`)), list('Renamed tickets', n.renamed.map((x) => `${x.from} → ${x.to}`)),
      list('Moved tickets', n.moved.map((x) => `${x.title}: ${x.from} → ${x.to}`)), list('New sprints', s.added), list('Removed sprints', s.removed), list('Renamed sprints', s.renamed.map((x) => `${x.from} → ${x.to}`)));
  }
  const slugName = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'tutorial';
  const download = (files, name) => {
    const blob = new Blob([makeZip(files)], { type: 'application/zip' });
    const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  /** Example files and a simulated AI, so the whole flow can be tried without a key and without tokens. */
  function demoRow() {
    const zip = () => {
      const blob = new Blob([makeZip(EXAMPLE_FILES.map((f) => ({ name: 'web-basics/' + f.name, text: f.text })).concat([{ name: 'web-basics/messy-notes.md', text: MESSY_NOTES }]))], { type: 'application/zip' });
      const a = h('a', { href: URL.createObjectURL(blob), download: 'tutorial-example.zip' }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    };
    if (updateSlug) return h('div', { class: 'imp-demo' },
      h('strong', {}, 'Start from the tutorial you have'),
      h('span', { class: 'muted small' }, 'Download it as markdown (one file per sprint), change the files in any editor, then drop them back here. Or try the demo: version 2 of the example.'),
      h('div', { class: 'imp-drop-btns', style: 'justify-content:flex-start' },
        h('button', { class: 'btn', type: 'button', dataset: { demo: 'current' }, onClick: () => download(packToFiles(up.old).map((f) => ({ name: slugName(up.tut.title) + '/' + f.name, text: f.text })), slugName(up.tut.title) + '.zip') }, 'Download the current tutorial (.zip)'),
        h('button', { class: 'btn', type: 'button', dataset: { demo: 'v2' }, onClick: async () => { if (fp.files.length && !window.confirm('Replace the files you added?')) return; fp.clear(); startOver(); await fp.add(exampleFilesV2()); run(); } }, 'Load version 2 of the example')));
    return h('div', { class: 'imp-demo' },
      h('strong', {}, 'Try it with no key and no tokens'),
      h('span', { class: 'muted small' }, 'An example tutorial (4 files, one per sprint) and a messy notes document for the simulated AI. Nothing is sent anywhere.'),
      h('div', { class: 'imp-drop-btns', style: 'justify-content:flex-start' },
        h('button', { class: 'btn', type: 'button', dataset: { demo: 'files' }, onClick: async () => { if (fp.files.length || text.trim()) { if (!window.confirm('Replace what you have here?')) return; } fp.clear(); text = ''; area.value = ''; startOver(); await fp.add(exampleFiles()); if (!title.value.trim()) title.value = 'Web basics (example)'; run(); } }, 'Load the example tutorial'),
        h('button', { class: 'btn', type: 'button', dataset: { demo: 'notes' }, onClick: () => { if (setDocument(MESSY_NOTES, '')) ai.useDemo(); } }, 'Load messy notes + simulated AI'),
        h('button', { class: 'btn', type: 'button', dataset: { demo: 'zip' }, onClick: zip }, 'Download the example (.zip)')));
  }
  /** Replaces the document (a file, a web address or a template). Asks first when something is already there. */
  function setDocument(newText, suggestedTitle) {
    if ((fp.files.length || text.trim()) && newText !== text && !window.confirm('Replace what you have here?')) return false;
    fp.clear();
    text = newText; area.value = newText; startOver(); notice = '';
    title.value = suggestedTitle && !/^#\s/m.test(newText) ? suggestedTitle : '';
    run(); return true;
  }
  function useTemplate() {
    const t = TEMPLATES.find((x) => x.id === tplSel.value); tplSel.value = '';
    if (t) setDocument(t.text, '');
  }
  async function fetchUrl() {
    const u = urlInp.value.trim();
    if (!u) { status.className = 'imp-err small'; status.textContent = 'Paste the link to a markdown file first.'; return; }
    urlBtn.disabled = true; urlBtn.textContent = 'Fetching…'; status.className = 'muted small'; status.textContent = '';
    try {
      const r = await api.importUrl(u);
      if (setDocument(r.text, r.name)) { status.textContent = `Loaded ${r.url.replace('https://', '')}`; }
    } catch (e) {
      status.className = 'imp-err small'; status.textContent = e.network ? 'You are offline. Connect to the internet to fetch a file from a web address.' : e.message;
    } finally { urlBtn.disabled = false; urlBtn.textContent = 'Fetch'; }
  }
  async function save() {
    if (busy || !hasDoc() || (!fp.files.length && text.length > MAX_BYTES)) return;
    clearTimeout(timer);
    last = build(); // rebuilt from what is on screen right now (text, levels and edits), never from an older preview
    if (!last.report.ok) { render(); return; }
    if (up.old) return saveUpdate();
    busy = true; create.disabled = true; create.textContent = 'Creating…'; status.textContent = ''; status.className = 'muted small';
    try {
      const made = await api.createTutorial(last.pack);
      await initTutorials(); // refresh the library, then open the new tutorial
      const t = (S.library || []).find((x) => x.id === made.id);
      if (t) openTutorial(t);
      location.hash = '#/';
    } catch (e) {
      busy = false; create.disabled = false; create.textContent = CREATE;
      status.className = 'imp-err small'; status.textContent = e.network ? 'You are offline. Connect to the internet to create a tutorial.' : e.message;
    }
  }
  async function saveUpdate() {
    const m = matchPacks(up.old, last.pack);
    busy = true; create.disabled = true; create.textContent = 'Checking…'; status.textContent = ''; status.className = 'muted small';
    const fail = (e) => { busy = false; create.disabled = false; create.textContent = CREATE; status.className = 'imp-err small'; status.textContent = e.network ? 'You are offline. Connect to the internet to update a tutorial.' : e.message; };
    try {
      const dry = await api.updateTutorial(up.tut.id, m.pack, true);
      if (dry.changed === false) { busy = false; create.disabled = false; create.textContent = CREATE; status.textContent = 'Nothing changed, so there is nothing to save.'; return; }
      const msg = `Save as version ${dry.version}?\n\n${plural(dry.kept_done, 'finished step')} stay finished.` + (dry.lost_done ? `\n${plural(dry.lost_done, 'finished step')} are in parts that no longer exist; they stop counting (kept, in case you bring those parts back).` : '') + (dry.lost_notes ? `\n${plural(dry.lost_notes, 'note or edit of yours')} belong to removed steps and will be hidden.` : '');
      if (!window.confirm(msg)) { busy = false; create.disabled = false; create.textContent = CREATE; return; }
      create.textContent = 'Updating…';
      await api.updateTutorial(up.tut.id, m.pack, false);
      await initTutorials();
      const t = (S.library || []).find((x) => x.id === up.tut.id);
      if (t) openTutorial(t);
      location.hash = '#/'; setTimeout(() => location.reload(), 50); // start fresh with the new version
    } catch (e) { fail(e); }
  }
  area.addEventListener('input', () => { if (fp.files.length) fp.clear(); text = area.value; startOver(); run(); });
  title.addEventListener('input', run);
  file.addEventListener('change', async () => {
    const f = file.files?.[0]; if (!f) return;
    if (f.size > MAX_BYTES) { text = ''; area.value = ''; startOver(); out.replaceChildren(h('p', { class: 'imp-err' }, `${f.name} is larger than 1 MB. Split it into several tutorials first.`)); return; }
    text = await f.text(); area.value = text; startOver();
    if (!title.value.trim() && !/^#\s/m.test(text)) title.value = f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
    run();
  });

  root.replaceChildren(h('div', { class: 'pad imp' },
    h('h1', {}, updateSlug ? `Update ${up.tut.title}` : 'New tutorial'),
    h('p', { class: 'muted' }, updateSlug ? `Now at version ${up.version}. Drop the edited files (or new ones). Tickets and steps are matched by name, so what you already ticked stays. You see what changes before anything is saved.` : 'Drop many markdown files (one per sprint is fine) or a whole folder. Headings become sprints, tickets and steps; you can fix the result before anything is saved.'),
    h('div', { class: 'imp-grid' },
      h('div', {}, demoRow(), fp.el, h('details', { class: 'imp-adv', open: !!text.trim() || undefined }, h('summary', {}, 'Or paste text, use a web address, or start from a sample'), tplSel, h('div', { class: 'imp-urlrow' }, urlInp, urlBtn), area), ai.el, title,
        h('details', { class: 'imp-adv' }, h('summary', {}, 'Change how headings are used'), h('div', { class: 'imp-sels' }, levelSel('sprint', 'Sprints'), levelSel('ticket', 'Tickets'), levelSel('step', 'Steps')),
          h('p', { class: 'muted small' }, 'Sprints are the big parts, tickets the lessons, steps the checklist inside a lesson. A single "# Title" at the top is used as the tutorial title. Changing this starts the review over.')),
        h('div', { class: 'imp-actions' }, create, h('a', { class: 'btn', href: '#/library' }, 'Cancel')), status),
      h('div', {}, out))));
  render();
  const waiting = takeHandedOver();
  if (waiting?.length) fp.add(waiting).then(() => { if (!title.value.trim() && fp.folder) { title.value = fp.folder.replace(/[-_]+/g, ' '); run(); } });
}
