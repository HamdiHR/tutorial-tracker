// Create a tutorial from markdown: paste or pick a file, see what the importer made of it, then save. Nothing is stored before "Create".
import { h } from './dom.js';
import { S } from './state.js';
import { api } from './api.js';
import { importMarkdown } from '../../hosted/import-md.js';
import { initTutorials, openTutorial } from './tutorials.js';

const MAX_BYTES = 1_000_000; // a document this large is far beyond what a pack can hold (4 MB, 3000 steps); refuse early with a clear message
const LEVELS = [['auto', 'Automatic'], ['0', 'Not used'], ['1', 'Heading 1  #'], ['2', 'Heading 2  ##'], ['3', 'Heading 3  ###'], ['4', 'Heading 4  ####'], ['5', 'Heading 5  #####'], ['6', 'Heading 6  ######']];

const sureness = (c) => (c >= 0.8 ? ['good', 'Looks well structured'] : c >= 0.5 ? ['mid', 'Check the structure below'] : ['low', 'The structure is a guess: check it, or add headings']);

export async function importView(root) {
  let text = '', fileName = '', busy = false, timer = null, last = null;
  const sel = { sprint: 'auto', ticket: 'auto', step: 'auto' };
  const title = h('input', { type: 'text', placeholder: 'Title (taken from the document)', class: 'imp-title', spellcheck: false });
  const area = h('textarea', { class: 'imp-text', rows: 12, placeholder: 'Paste your markdown here…', spellcheck: false });
  const file = h('input', { type: 'file', accept: '.md,.markdown,.txt,text/markdown,text/plain' });
  const status = h('p', { class: 'muted small' });
  const out = h('div', { class: 'imp-out' });
  const create = h('button', { class: 'btn primary', type: 'button', disabled: true, onClick: save }, 'Create tutorial');
  const levelSel = (key, label) => h('label', { class: 'imp-sel' }, h('span', {}, label),
    h('select', { onChange: (e) => { sel[key] = e.target.value; run(); } }, LEVELS.map(([v, t]) => h('option', { value: v }, t))));

  const opts = () => {
    const structure = {};
    for (const k of ['sprint', 'ticket', 'step']) if (sel[k] !== 'auto') structure[k] = Number(sel[k]);
    return { title: title.value.trim() || undefined, structure };
  };
  function run() { clearTimeout(timer); timer = setTimeout(render, 250); }
  function render() {
    last = null; create.disabled = true;
    if (!text.trim()) { out.replaceChildren(h('p', { class: 'muted' }, 'Paste some markdown or choose a file to see how it would become a tutorial.')); return; }
    if (text.length > MAX_BYTES) { out.replaceChildren(h('p', { class: 'imp-err' }, 'This document is larger than 1 MB. Split it into several tutorials first.')); return; }
    let r;
    try { r = importMarkdown(text, opts()); } catch (e) { out.replaceChildren(h('p', { class: 'imp-err' }, 'Could not read this document: ' + e.message)); return; }
    last = r;
    const { report, pack } = r;
    const [cls, label] = sureness(report.confidence);
    const c = report.counts;
    const st = report.structure;
    const lv = (n) => (n ? `heading ${n}` : 'not used');
    const tree = h('div', { class: 'imp-tree' }, pack.sprints.map((sp) => {
      const ts = pack.tickets.filter((t) => t.sprint === sp.id);
      return h('details', { open: pack.sprints.length === 1 || undefined }, h('summary', {}, h('strong', {}, sp.title), h('span', { class: 'muted' }, ` · ${ts.length} ticket${ts.length === 1 ? '' : 's'}`)),
        h('ul', {}, ts.slice(0, 200).map((t) => h('li', {}, t.title, h('span', { class: 'muted' }, ` · ${t.steps.length} step${t.steps.length === 1 ? '' : 's'}${t.kind === 'ref' ? ' · reading only' : ''}`))),
          ts.length > 200 ? h('li', { class: 'muted' }, `… and ${ts.length - 200} more`) : null));
    }));
    out.replaceChildren(
      h('div', { class: 'imp-head' }, h('span', { class: 'imp-conf ' + cls }, label), h('span', { class: 'muted' }, `${c.sprints} sprint${c.sprints === 1 ? '' : 's'} · ${c.tickets} ticket${c.tickets === 1 ? '' : 's'}${c.refs ? ` (+${c.refs} reading only)` : ''} · ${c.steps} step${c.steps === 1 ? '' : 's'}`)),
      h('p', { class: 'muted small' }, `Sprints = ${lv(st.sprint)}, tickets = ${lv(st.ticket)}, steps = ${lv(st.step)}${st.title ? '; the first # heading is the title' : ''}.`),
      report.errors.length ? h('ul', { class: 'imp-err' }, report.errors.slice(0, 5).map((e) => h('li', {}, e))) : null,
      report.warnings.length ? h('ul', { class: 'imp-warn' }, report.warnings.map((w) => h('li', {}, w.message))) : null,
      tree);
    if (!title.value.trim()) title.placeholder = pack.title;
    create.disabled = !report.ok || busy;
  }
  async function save() {
    if (busy || !text.trim() || text.length > MAX_BYTES) return;
    clearTimeout(timer);
    last = importMarkdown(text, opts()); // rebuilt from what is on screen right now, never from an older preview
    if (!last.report.ok) { render(); return; }
    busy = true; create.disabled = true; create.textContent = 'Creating…'; status.textContent = ''; status.className = 'muted small';
    try {
      const made = await api.createTutorial(last.pack);
      await initTutorials(); // refresh the library, then open the new tutorial
      const t = (S.library || []).find((x) => x.id === made.id);
      if (t) openTutorial(t);
      location.hash = '#/';
    } catch (e) {
      busy = false; create.disabled = false; create.textContent = 'Create tutorial';
      status.className = 'imp-err small'; status.textContent = e.network ? 'You are offline. Connect to the internet to create a tutorial.' : e.message;
    }
  }
  area.addEventListener('input', () => { text = area.value; fileName = ''; run(); });
  title.addEventListener('input', run);
  file.addEventListener('change', async () => {
    const f = file.files?.[0]; if (!f) return;
    if (f.size > MAX_BYTES) { text = ''; area.value = ''; out.replaceChildren(h('p', { class: 'imp-err' }, `${f.name} is larger than 1 MB. Split it into several tutorials first.`)); return; }
    text = await f.text(); area.value = text; fileName = f.name;
    if (!title.value.trim() && !/^#\s/m.test(text)) title.value = f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
    run();
  });

  root.replaceChildren(h('div', { class: 'pad imp' },
    h('h1', {}, 'Create a tutorial'),
    h('p', { class: 'muted' }, 'Paste a markdown document or choose a file. Headings become sprints, tickets and steps; you see the result before anything is saved.'),
    h('div', { class: 'imp-grid' },
      h('div', {}, h('label', { class: 'imp-file' }, h('span', {}, 'Choose a file (.md, .txt)'), file), area, title,
        h('details', { class: 'imp-adv' }, h('summary', {}, 'Change how headings are used'), h('div', { class: 'imp-sels' }, levelSel('sprint', 'Sprints'), levelSel('ticket', 'Tickets'), levelSel('step', 'Steps')),
          h('p', { class: 'muted small' }, 'Sprints are the big parts, tickets the lessons, steps the checklist inside a lesson. A single "# Title" at the top is used as the tutorial title.')),
        h('div', { class: 'imp-actions' }, create, h('a', { class: 'btn', href: '#/library' }, 'Cancel')), status),
      h('div', {}, out))));
  render();
}
