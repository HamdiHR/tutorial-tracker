// The map of a tutorial: one column per sprint, one box per ticket, arrows for the reading order and for "needs first" links.
// Pure drawing from a pack; it changes nothing. Clicking a box or a sprint title calls onSelect(kind, id).
import { h } from './dom.js';
import { layout, edges, W, NH, GY, TOP } from './map-layout.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (name, attrs = {}) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

function pathFor(e) {
  const a = e.from, b = e.to;
  if (e.kind === 'order') return `M ${a.x + W / 2} ${a.y + NH} L ${b.x + W / 2} ${b.y - 3}`;
  if (a.x === b.x) { const x = a.x + W; const y1 = a.y + NH / 2, y2 = b.y + NH / 2; return `M ${x} ${y1} C ${x + 38} ${y1} ${x + 38} ${y2} ${x + 3} ${y2}`; }
  const fwd = b.x > a.x, x1 = fwd ? a.x + W : a.x, x2 = fwd ? b.x - 3 : b.x + W + 3, y1 = a.y + NH / 2, y2 = b.y + NH / 2, dx = Math.max(30, Math.abs(x2 - x1) / 2) * (fwd ? 1 : -1);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`;
}

const MARK = { added: '＋ new', changed: '✎ changed', renamed: '✎ renamed', moved: '⇄ moved' };
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** pack: a valid pack. opts: {selected: {kind, id} | null, onSelect(kind, id)} */
export function mapView(pack, { selected = null, onSelect = () => {}, marks = null } = {}) {
  const lay = layout(pack), es = edges(lay);
  const board = h('div', { class: 'map-board', style: `width:${lay.width}px;height:${lay.height}px` });
  const g = svg('svg', { class: 'map-svg', width: lay.width, height: lay.height, viewBox: `0 0 ${lay.width} ${lay.height}`, 'aria-hidden': 'true' });
  const defs = svg('defs');
  for (const [id, cls] of [['mk-order', 'order'], ['mk-next', 'next'], ['mk-needs', 'needs']]) {
    const m = svg('marker', { id, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' });
    m.append(svg('path', { d: 'M 0 0 L 10 5 L 0 10 z', class: 'map-head ' + cls })); defs.append(m);
  }
  g.append(defs);
  for (const e of es) g.append(svg('path', { d: pathFor(e), class: 'map-edge ' + e.kind, 'marker-end': `url(#mk-${e.kind})`, fill: 'none' }));
  board.append(g);
  for (const l of lay.lanes) {
    const on = selected?.kind === 'sprint' && selected.id === l.sprint.id;
    board.append(h('button', { type: 'button', class: 'map-lane' + (on ? ' on' : ''), style: `left:${l.x}px;width:${W}px`, dataset: { sprint: l.sprint.id }, 'aria-pressed': String(on), title: l.sprint.title, onClick: () => onSelect('sprint', l.sprint.id) },
      h('span', { class: 'map-lane-n' }, 'Sprint ' + l.sprint.id), h('b', { class: 'ell' }, l.sprint.title)));
    for (const n of l.nodes) {
      const t = n.ticket, isOn = selected?.kind === 'ticket' && selected.id === t.id, needs = (t.dependsOn || []).length;
      board.append(h('button', { type: 'button', class: 'map-node' + (t.kind === 'ref' ? ' ref' : '') + (isOn ? ' on' : '') + (marks?.[t.id] ? ' mk-' + marks[t.id] : ''), style: `left:${n.x}px;top:${n.y}px;width:${W}px;height:${NH}px`, dataset: { ticket: t.id },
        'aria-pressed': String(isOn), 'aria-label': `${t.title}, ${t.steps.length} steps${t.kind === 'ref' ? ', reading only' : ''}${needs ? `, needs ${needs} first` : ''}`, onClick: () => onSelect('ticket', t.id) },
        h('b', { class: 'ell' }, clip(t.title, 40)),
        h('span', { class: 'muted small' }, t.kind === 'ref' ? 'reading only' : `${t.steps.length} step${t.steps.length === 1 ? '' : 's'}`, needs ? ` · needs ${needs} first` : ''),
        marks?.[t.id] ? h('span', { class: 'map-mark ' + marks[t.id] }, MARK[marks[t.id]]) : null));
    }
    if (l.more) board.append(h('div', { class: 'map-more muted small', style: `left:${l.x}px;top:${TOP + l.nodes.length * (NH + GY)}px;width:${W}px` }, `+${l.more} more tickets (see the outline)`));
  }
  const legend = h('div', { class: 'map-legend muted small' },
    h('span', {}, h('i', { class: 'lg order' }), ' reading order'), h('span', {}, h('i', { class: 'lg next' }), ' next sprint'), h('span', {}, h('i', { class: 'lg needs' }), ' needs first'), h('span', {}, h('i', { class: 'lg box ref' }), ' reading only'), marks ? h('span', {}, h('i', { class: 'lg box mk-added' }), ' new ', h('i', { class: 'lg box mk-changed' }), ' changed') : null);
  return h('div', { class: 'map-wrap' }, h('div', { class: 'map-scroll', tabIndex: 0, role: 'group', 'aria-label': 'Map of the tutorial' }, board), legend);
}
