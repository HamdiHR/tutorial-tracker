// The Library: the tutorials I follow, which one is open, and switching between them (hosted app).
import { h, bar } from './dom.js';
import { S, ls } from './state.js';
import { api, setTutorial } from './api.js';

const KEY = 'tt.active', LIB = 'tt.lib';

/** Load the list and re-open the tutorial that was open last time (tutorial #1 when unknown). */
export async function initTutorials() {
  S.library = [];
  try { S.library = (await api.library()).tutorials || []; try { localStorage.setItem(LIB, JSON.stringify(S.library)); } catch {} }
  catch { try { S.library = JSON.parse(localStorage.getItem(LIB) || '[]'); } catch { S.library = []; } } // offline: the list seen last time
  const want = ls(KEY);
  const hit = want && S.library.find((t) => t.id === want && !t.builtin);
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

export async function libraryView(root) {
  const lib = S.library || [];
  root.replaceChildren(h('div', { class: 'pad' },
    h('h1', {}, 'Library'),
    h('p', { class: 'muted' }, 'The tutorials you follow. Each one has its own board, timeline, plan and progress.'),
    h('p', {}, h('a', { class: 'btn primary', href: '#/import' }, '＋ Create a tutorial from markdown')),
    h('div', { class: 'lib-grid' }, ...lib.map((t) => {
      const on = S.tutorial && S.tutorial.id === t.id;
      return h('a', { class: 'lib-card' + (on ? ' on' : ''), href: `#/open/${encodeURIComponent(t.slug)}` },
        h('strong', {}, t.title), on ? h('span', { class: 'badge soft' }, 'Open') : null,
        t.description ? h('p', { class: 'muted small' }, t.description) : null,
        h('span', { class: 'muted small' }, `${t.steps_done} step${t.steps_done === 1 ? '' : 's'} done`));
    }))));
}

/** Sidebar block: the open tutorial's name and a way to the Library. Only shown when there is more than one. */
export function switcher() {
  if (!hasSeveral() || !S.tutorial) return null;
  return h('a', { class: 'tut-switch', href: '#/library', title: 'Switch tutorial' }, h('span', { class: 'muted small' }, 'Tutorial'), h('strong', {}, S.tutorial.title), h('span', { class: 'chev' }, '⇅'));
}
