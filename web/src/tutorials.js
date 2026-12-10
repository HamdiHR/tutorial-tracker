// The Library: the tutorials I follow, which one is open, and switching between them (hosted app).
import { h, bar } from './dom.js';
import { S, ls } from './state.js';
import { api, setTutorial } from './api.js';
import { readDropped, handOver } from './drop.js';
import { wantDemo } from './ai/demo.js';
import { validatePack } from '../../hosted/pack.js';
import { packToFiles } from '../../hosted/pack-md.js';
import { makeZip } from './zip.js';

const KEY = 'tt.active', LIB = 'tt.lib';

/** Load the list and re-open the tutorial that was open last time (tutorial #1 when unknown). */
export async function initTutorials() {
  S.library = [];
  try { S.library = (await api.library()).tutorials || []; try { localStorage.setItem(LIB, JSON.stringify(S.library)); } catch {} }
  catch { try { S.library = JSON.parse(localStorage.getItem(LIB) || '[]'); } catch { S.library = []; } } // offline: the list seen last time
  const want = ls(KEY);
  const hit = want && S.library.find((t) => t.id === want && !t.builtin && t.status !== 'archived');
  setTutorial(hit ? hit.id : null);
  S.tutorial = hit || S.library.find((t) => t.builtin) || null;
}

/** Make another tutorial the open one. The URL stays the same shape (#/board, #/t/...), only the data behind it changes. */
export function openTutorial(t) {
  if (!t || (S.tutorial && t.id === S.tutorial.id)) return;
  setTutorial(t.builtin ? null : t.id);
  ls(KEY, t.builtin ? '' : t.id);
  S.tutorial = t;
  S.overview = null;
  S.activeTicket = null;
}

export const hasSeveral = () => (S.library || []).length > 1;

const fname = (t) => String(t || 'tutorial').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'tutorial';
const save = (blob, name) => { const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };

export async function libraryView(root) {
  const lib = S.library || [];
  const msg = h('p', { class: 'lib-msg small', role: 'status' });
  const say = (t, bad) => { msg.textContent = t; msg.className = 'lib-msg small ' + (bad ? 'bad' : 'muted'); };
  const refresh = async () => { await initTutorials(); await libraryView(root); };
  const run = async (what, fn) => { try { say(what + '…'); await fn(); await refresh(); } catch (e) { say(e.message || 'That did not work. Try again.', true); } };
  const setStatus = (t, status, done) => run(done, () => api.setTutorialStatus(t.id, status));
  const dup = (t) => run('Copying', async () => { const got = await api.getPack(t.id); await api.createTutorial({ ...got.pack, title: ('Copy of ' + t.title).slice(0, 300) }); });
  const exportZip = async (t) => { try { const got = await api.getPack(t.id); const n = fname(t.title); save(new Blob([makeZip(packToFiles(got.pack).map((f) => ({ name: n + '/' + f.name, text: f.text })))], { type: 'application/zip' }), n + '.zip'); say('Saved ' + n + '.zip: one markdown file per sprint. Drop it back to make a new tutorial.'); } catch (e) { say(e.message || 'Could not export.', true); } };
  const exportJson = async (t) => { try { const got = await api.getPack(t.id); save(new Blob([JSON.stringify(got.pack, null, 2)], { type: 'application/json' }), fname(t.title) + '.tutorial.json'); say('Saved ' + fname(t.title) + '.tutorial.json. Use "Import a tutorial file" to add it to any account.'); } catch (e) { say(e.message || 'Could not export.', true); } };
  const importJson = async (file) => {
    let pack; try { pack = JSON.parse(await file.text()); } catch { return say('That file is not a tutorial file (it is not valid JSON).', true); }
    const v = validatePack(pack); if (!v.ok) return say('That file is not a valid tutorial: ' + v.errors.slice(0, 2).join(' '), true);
    const steps = pack.tickets.reduce((n, t) => n + t.steps.length, 0);
    if (!window.confirm(`Add "${pack.title}" (${pack.tickets.length} tickets, ${steps} steps) to your tutorials? It starts with no progress.`)) return;
    run('Adding', () => api.createTutorial(pack));
  };
  const pick = h('input', { type: 'file', accept: '.json,application/json', hidden: true, dataset: { importFile: '1' }, onChange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importJson(f); } });
  const zone = h('div', { class: 'imp-drop big lib-drop', dataset: { dropzone: '1' } },
    h('strong', {}, 'Drop .md files or a whole folder to make a new tutorial'),
    h('span', { class: 'muted small' }, 'One file per sprint works best. You will see how it is read before anything is saved.'),
    h('div', { class: 'imp-drop-btns' }, h('a', { class: 'btn primary', href: '#/import' }, '＋ New tutorial'), h('a', { class: 'btn', href: '#/import', dataset: { demo: 'home' }, onClick: () => wantDemo() }, 'Try the demo (no key, no tokens)'),
      h('button', { class: 'btn', type: 'button', dataset: { importBtn: '1' }, onClick: () => pick.click() }, 'Import a tutorial file (.json)'), pick));
  zone.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); zone.classList.add('hot'); } });
  zone.addEventListener('dragleave', () => zone.classList.remove('hot'));
  zone.addEventListener('drop', async (e) => {
    e.preventDefault(); zone.classList.remove('hot');
    const fl = [...(e.dataTransfer?.files || [])];
    if (fl.length === 1 && /\.json$/i.test(fl[0].name)) return importJson(fl[0]);
    const list = await readDropped(e.dataTransfer);
    if (list.length) { handOver(list); location.hash = '#/import'; }
  });
  const card = (t) => {
    const on = S.tutorial && S.tutorial.id === t.id, st = t.status || 'active';
    const act = [];
    if (t.owned && !t.builtin && st !== 'archived') act.push(h('a', { class: 'btn', href: `#/import/${encodeURIComponent(t.slug)}`, dataset: { update: t.slug } }, 'Update'));
    if (st === 'active') act.push(h('button', { class: 'btn', type: 'button', dataset: { act: 'pause' }, onClick: () => setStatus(t, 'paused', 'Pausing') }, 'Pause'));
    if (st === 'paused') act.push(h('button', { class: 'btn', type: 'button', dataset: { act: 'resume' }, onClick: () => setStatus(t, 'active', 'Resuming') }, 'Resume'));
    if (st === 'archived') act.push(h('button', { class: 'btn', type: 'button', dataset: { act: 'restore' }, onClick: () => setStatus(t, 'active', 'Restoring') }, 'Restore'));
    else act.push(h('button', { class: 'btn', type: 'button', dataset: { act: 'archive' }, onClick: () => setStatus(t, 'archived', 'Archiving') }, 'Archive'));
    act.push(h('details', { class: 'lib-more' }, h('summary', { class: 'btn' }, 'More'),
      h('div', { class: 'lib-more-menu' },
        h('button', { class: 'btn', type: 'button', dataset: { act: 'duplicate' }, onClick: () => dup(t) }, 'Duplicate as a new tutorial'),
        h('button', { class: 'btn', type: 'button', dataset: { act: 'export-zip' }, onClick: () => exportZip(t) }, 'Export as markdown (.zip)'),
        h('button', { class: 'btn', type: 'button', dataset: { act: 'export-json' }, onClick: () => exportJson(t) }, 'Export as a tutorial file (.json)'))));
    return h('div', { class: 'lib-card' + (on ? ' on' : '') + (st !== 'active' ? ' ' + st : ''), dataset: { slug: t.slug, status: st } },
      h('a', { class: 'lib-open', href: `#/open/${encodeURIComponent(t.slug)}` },
        h('strong', {}, t.title), on ? h('span', { class: 'badge soft' }, 'Open') : null, st === 'paused' ? h('span', { class: 'badge soft' }, 'Paused') : null,
        t.description ? h('p', { class: 'muted small' }, t.description) : null,
        h('span', { class: 'muted small' }, `${t.steps_done} step${t.steps_done === 1 ? '' : 's'} done · version ${t.latest_version || 1}`)),
      h('div', { class: 'lib-actions' }, ...act));
  };
  const shown = lib.filter((t) => t.status !== 'archived'), archived = lib.filter((t) => t.status === 'archived');
  root.replaceChildren(h('div', { class: 'pad' },
    h('h1', {}, 'Tutorials'),
    h('p', { class: 'muted' }, 'The tutorials you follow. Each one has its own board, timeline, plan and progress. Pause one to set it aside; archive one to hide it. Nothing is deleted, and your progress stays.'),
    zone, msg,
    h('div', { class: 'lib-grid' }, ...shown.map(card)),
    archived.length ? h('details', { class: 'lib-arch', dataset: { archived: '1' } }, h('summary', {}, `Archived (${archived.length})`), h('div', { class: 'lib-grid' }, ...archived.map(card))) : null));
}

/** Sidebar block: the open tutorial's name and a way to the Library. Only shown when there is more than one. */
export function switcher() {
  if (!hasSeveral() || !S.tutorial) return null;
  return h('a', { class: 'tut-switch', href: '#/library', title: 'Switch tutorial' }, h('span', { class: 'muted small' }, 'Tutorial'), h('strong', {}, S.tutorial.title), h('span', { class: 'chev' }, '⇅'));
}
