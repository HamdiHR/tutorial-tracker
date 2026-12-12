// Where the boxes and arrows of the map go. Pure (no page needed), so it can be tested.
export const W = 208, NH = 58, GX = 52, GY = 26, PADX = 16, TOP = 52, PADY = 16, MAX_PER_LANE = 30;
export const SIZE = { W, NH, TOP };
/** Where every box goes. lanes: [{sprint, x, nodes:[{ticket, x, y}], more}] */
export function layout(pack) {
  const bySprint = new Map(pack.sprints.map((s) => [s.id, []]));
  for (const t of pack.tickets) bySprint.get(t.sprint)?.push(t);
  const lanes = pack.sprints.map((sprint, i) => {
    const all = (bySprint.get(sprint.id) || []).slice().sort((a, b) => (a.ord ?? 0) - (b.ord ?? 0));
    const shown = all.slice(0, MAX_PER_LANE), x = PADX + i * (W + GX);
    return { sprint, x, nodes: shown.map((ticket, j) => ({ ticket, x, y: TOP + j * (NH + GY) })), more: all.length - shown.length };
  });
  const rows = Math.max(1, ...lanes.map((l) => l.nodes.length + (l.more ? 1 : 0)));
  return { lanes, width: PADX * 2 + lanes.length * W + Math.max(0, lanes.length - 1) * GX, height: TOP + rows * (NH + GY) + PADY };
}

/** The arrows: reading order inside a sprint, a link from the last box of a sprint to the first of the next, and needs-first links. */
export function edges(lay) {
  const pos = new Map(); for (const l of lay.lanes) for (const n of l.nodes) pos.set(n.ticket.id, n);
  const out = [];
  lay.lanes.forEach((l, i) => {
    l.nodes.forEach((n, j) => { if (j) out.push({ kind: 'order', from: l.nodes[j - 1], to: n }); });
    const next = lay.lanes.slice(i + 1).find((x) => x.nodes.length);
    if (l.nodes.length && next && !l.more) out.push({ kind: 'next', from: l.nodes[l.nodes.length - 1], to: next.nodes[0] });
  });
  for (const l of lay.lanes) for (const n of l.nodes) for (const d of n.ticket.dependsOn || []) { const from = pos.get(d); if (from && from !== n) out.push({ kind: 'needs', from, to: n }); }
  return out;
}

