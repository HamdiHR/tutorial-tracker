// The "many files" part of the import screen: a drop zone (files or whole folders), the list of files in reading order
// (drag a row or use the arrows), what each file turned into, and the choice between "each file is a sprint" and "one long document".
import { h } from './dom.js';
import { readDropped, readTexts, byName, MAX_FILES } from './drop.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const kb = (n) => (n < 1024 ? n + ' B' : Math.round(n / 102.4) / 10 + ' KB');
const isFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');

export function filesPanel({ onChange }) {
  const st = { files: [], mode: 'sprint', info: [], notes: [], ordered: false };
  let dragFrom = -1, hot = false;
  const el = h('div', { class: 'imp-files' });
  const input = h('input', { type: 'file', multiple: true, accept: '.md,.markdown,.txt,text/markdown,text/plain', hidden: true, 'aria-label': 'Choose files' });
  const folder = h('input', { type: 'file', multiple: true, hidden: true, 'aria-label': 'Choose a folder' });
  folder.setAttribute('webkitdirectory', '');
  input.addEventListener('change', () => { add([...input.files]); input.value = ''; });
  folder.addEventListener('change', () => { add([...folder.files]); folder.value = ''; });

  async function add(list) {
    if (!list.length) return;
    const have = st.files.reduce((n, f) => n + f.size, 0);
    const { added, skipped } = await readTexts(list, { have: st.files.length, haveBytes: have });
    const known = new Map(st.files.map((f, i) => [f.path, i]));
    let fresh = [];
    for (const f of added) { if (known.has(f.path)) st.files[known.get(f.path)] = f; else fresh.push(f); } // the same path again replaces it
    fresh.sort(byName);
    st.files = [...st.files, ...fresh];
    if (!st.ordered) st.files.sort(byName);
    st.notes = skipped.map((s) => `${s.name}: ${s.why}`);
    st.info = [];
    changed();
  }
  const changed = () => { paint(); onChange(); };
  const move = (from, to) => {
    if (to < 0 || to >= st.files.length || from === to) return;
    const [f] = st.files.splice(from, 1); st.files.splice(to, 0, f);
    st.ordered = true; st.info = []; changed();
  };

  function dropZone() {
    const big = !st.files.length;
    const z = h('div', { class: 'imp-drop' + (big ? ' big' : '') + (hot ? ' hot' : ''), dataset: { dropzone: '1' } },
      h('strong', {}, big ? 'Drop your .md files or a whole folder here' : 'Drop more files here'),
      h('span', { class: 'muted small' }, `Many at once is fine. One file per sprint works best; the file names (00, 01, 02…) give the order. Up to ${MAX_FILES} files of 1 MB each.`),
      h('div', { class: 'imp-drop-btns' },
        h('button', { class: 'btn primary', type: 'button', onClick: () => input.click() }, 'Choose files'),
        h('button', { class: 'btn', type: 'button', onClick: () => folder.click() }, 'Choose a folder')));
    return z;
  }
  function row(f, i) {
    const inf = st.info[i];
    const li = h('li', { class: 'imp-frow', draggable: 'true', dataset: { file: f.path } },
      h('span', { class: 'imp-grip', 'aria-hidden': 'true' }, '⋮⋮'),
      h('span', { class: 'imp-fname ell', title: f.path }, f.path),
      h('span', { class: 'muted small imp-fsize' }, kb(f.size)),
      inf ? h('span', { class: 'imp-chip ' + (inf.ok ? (inf.confidence >= 0.8 ? 'good' : 'mid') : 'low') }, inf.ok ? `${plural(inf.sprints, 'sprint')} · ${plural(inf.tickets, 'ticket')} · ${plural(inf.steps, 'step')}` : 'problem') : h('span', { class: 'muted small' }, '…'),
      h('button', { type: 'button', class: 'imp-ib', title: 'Move up', 'aria-label': `Move ${f.path} up`, onClick: () => move(i, i - 1) }, '↑'),
      h('button', { type: 'button', class: 'imp-ib', title: 'Move down', 'aria-label': `Move ${f.path} down`, onClick: () => move(i, i + 1) }, '↓'),
      h('button', { type: 'button', class: 'imp-ib', title: 'Remove', 'aria-label': `Remove ${f.path}`, onClick: () => { st.files.splice(i, 1); st.info = []; changed(); } }, '✕'));
    li.addEventListener('dragstart', (e) => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', f.path); } catch {} });
    li.addEventListener('dragover', (e) => { if (dragFrom >= 0) { e.preventDefault(); li.classList.add('over'); } });
    li.addEventListener('dragleave', () => li.classList.remove('over'));
    li.addEventListener('drop', (e) => { if (dragFrom < 0) return; e.preventDefault(); e.stopPropagation(); const from = dragFrom; dragFrom = -1; move(from, i); });
    li.addEventListener('dragend', () => { dragFrom = -1; li.classList.remove('over'); });
    return li;
  }
  function paint() {
    const n = st.files.length;
    el.replaceChildren(dropZone(), input, folder,
      st.notes.length ? h('ul', { class: 'imp-warn small' }, st.notes.map((x) => h('li', {}, 'Skipped ' + x))) : null,
      n ? h('div', { class: 'imp-flist' },
        h('div', { class: 'imp-fhead' }, h('strong', {}, plural(n, 'file') + ' added'), h('span', { class: 'muted small' }, 'Drag a row, or use the arrows, to change the order.'),
          h('button', { class: 'btn', type: 'button', onClick: () => { st.files = []; st.info = []; st.notes = []; st.ordered = false; changed(); } }, 'Clear all')),
        h('ul', { class: 'imp-frows' }, st.files.map(row)),
        h('div', { class: 'imp-mode', role: 'radiogroup', 'aria-label': 'How to read the files' },
          h('label', {}, h('input', { type: 'radio', name: 'fmode', value: 'sprint', checked: st.mode === 'sprint' || undefined, onChange: () => { st.mode = 'sprint'; st.info = []; changed(); } }), ' Each file is a sprint (or several)'),
          h('label', {}, h('input', { type: 'radio', name: 'fmode', value: 'long', checked: st.mode === 'long' || undefined, onChange: () => { st.mode = 'long'; st.info = []; changed(); } }), ' Join them into one long document'))) : null);
  }
  // dropping anywhere on the panel (or the page) adds files; dragging a row inside the list does not
  const over = (e) => { if (!isFiles(e)) return; e.preventDefault(); if (!hot) { hot = true; el.querySelector('.imp-drop')?.classList.add('hot'); } };
  const out = () => { hot = false; el.querySelector('.imp-drop')?.classList.remove('hot'); };
  const drop = async (e) => { if (!isFiles(e)) return; e.preventDefault(); out(); add(await readDropped(e.dataTransfer)); };
  el.addEventListener('dragover', over); el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) out(); }); el.addEventListener('drop', drop);
  paint();
  return {
    el,
    get files() { return st.files; },
    get mode() { return st.mode; },
    /** top folder shared by all files (a dropped or chosen folder), used as the tutorial's suggested name */
    get folder() { const tops = new Set(st.files.map((f) => f.path.split('/')[0])); return st.files.length && st.files.every((f) => f.path.includes('/')) && tops.size === 1 ? [...tops][0] : ''; },
    add,
    setInfo(info) { st.info = info; paint(); },
    clear() { st.files = []; st.info = []; st.notes = []; st.ordered = false; paint(); },
    drop, over, out,
  };
}
