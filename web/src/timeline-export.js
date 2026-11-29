// Timeline export: draws the schedule as one SVG (light theme, readable on paper), then saves it as SVG, PNG or prints it (PDF).
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const day = (d) => Math.round(Date.parse(d + 'T00:00:00Z') / 864e5);
const fmt = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
const COLORS = { done: '#2e9e6a', progress: '#3b82f6', review: '#a855f7', todo: '#94a3b8', blocked: '#ef4444' };

export function buildTimelineSvg(sch, title = 'Tutorial Tracker timeline') {
  const rows = [];
  for (const sp of sch.sprints || []) {
    const items = (sp.schedule || []).filter((t) => t.start && t.due);
    if (!items.length) continue;
    rows.push({ head: sp.title && /^sprint/i.test(sp.title) ? sp.title : `Sprint ${sp.id}${sp.title ? ' · ' + sp.title : ''}` });
    for (const t of items) rows.push({ t });
  }
  const all = rows.filter((r) => r.t);
  if (!all.length) return null;
  const lo = Math.min(...all.map((r) => day(r.t.start))), hi = Math.max(...all.map((r) => day(r.t.due)));
  const span = Math.max(1, hi - lo + 1), LABEL = 300, PAD = 24, RH = 22, HEAD = 70;
  const W = Math.max(900, Math.min(2400, LABEL + PAD * 2 + span * 14)), plot = W - LABEL - PAD * 2, px = plot / span;
  const H = HEAD + rows.length * RH + PAD;
  const team = new Map((sch.team || []).map((m) => [m.id, m]));
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Segoe UI, Arial, sans-serif">`,
    `<rect width="${W}" height="${H}" fill="#ffffff"/>`, `<text x="${PAD}" y="30" font-size="18" font-weight="700" fill="#0f172a">${esc(title)}</text>`,
    `<text x="${PAD}" y="48" font-size="11" fill="#64748b">${fmt(lo)} to ${fmt(hi)} · ${all.length} tasks</text>`];
  // week grid
  for (let d = lo; d <= hi + 1; d++) {
    const dt = new Date(d * 864e5);
    if (dt.getUTCDay() === 1 || d === lo) { const x = LABEL + PAD + (d - lo) * px; out.push(`<line x1="${x}" y1="${HEAD - 8}" x2="${x}" y2="${H - PAD + 6}" stroke="#e2e8f0"/>`, `<text x="${x + 3}" y="${HEAD - 12}" font-size="9" fill="#94a3b8">${fmt(d).slice(5)}</text>`); }
  }
  const today = Math.round(Date.now() / 864e5);
  if (today >= lo && today <= hi) { const x = LABEL + PAD + (today - lo) * px; out.push(`<line x1="${x}" y1="${HEAD - 8}" x2="${x}" y2="${H - PAD + 6}" stroke="#ef4444" stroke-dasharray="4 3"/>`, `<text x="${x + 3}" y="${HEAD - 24}" font-size="9" fill="#ef4444">today</text>`); }
  rows.forEach((r, i) => {
    const y = HEAD + i * RH;
    if (r.head) { out.push(`<text x="${PAD}" y="${y + 15}" font-size="12" font-weight="700" fill="#0f172a">${esc(r.head)}</text>`); return; }
    const t = r.t, a = day(t.start), b = day(t.due), x = LABEL + PAD + (a - lo) * px, w = Math.max(4, (b - a + 1) * px);
    const st = t.history || t.status === 'done' ? 'done' : (COLORS[t.status] ? t.status : 'todo'), pr = t.steps ? Math.min(1, (t.done || 0) / t.steps) : 0, who = team.get(t.member);
    const full = `${t.id} ${t.title}`, label = full.length > 46 ? full.slice(0, 45) + '…' : full;
    out.push(`<text x="${PAD + 8}" y="${y + 15}" font-size="11" fill="#334155">${esc(label)}</text>`,
      `<rect x="${x}" y="${y + 4}" width="${w}" height="${RH - 8}" rx="4" fill="${COLORS[st]}" opacity=".35"/>`,
      pr > 0 ? `<rect x="${x}" y="${y + 4}" width="${w * pr}" height="${RH - 8}" rx="4" fill="${COLORS[st]}"/>` : '',
      team.size > 1 && who ? `<text x="${x + w + 4}" y="${y + 15}" font-size="9" fill="#64748b">${esc(who.name)}</text>` : '');
  });
  out.push('</svg>');
  return out.join('\n');
}

const save = (blob, name) => { const url = URL.createObjectURL(blob); const a = Object.assign(document.createElement('a'), { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000); };

export function downloadSvg(sch) { const s = buildTimelineSvg(sch); if (!s) return false; save(new Blob([s], { type: 'image/svg+xml' }), 'tutorial-timeline.svg'); return true; }

export async function downloadPng(sch) {
  const s = buildTimelineSvg(sch); if (!s) return false;
  const img = new Image(); const url = URL.createObjectURL(new Blob([s], { type: 'image/svg+xml' }));
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('Could not draw the image')); img.src = url; });
  const k = 2, c = Object.assign(document.createElement('canvas'), { width: img.width * k, height: img.height * k });
  const g = c.getContext('2d'); g.scale(k, k); g.drawImage(img, 0, 0); URL.revokeObjectURL(url);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png')); if (!blob) throw new Error('Image is too large for this browser. Use SVG instead.');
  save(blob, 'tutorial-timeline.png'); return true;
}

/** PDF through the browser's print dialog ("Save as PDF"), in a hidden frame so no pop-up is needed. */
export function printTimeline(sch) {
  const s = buildTimelineSvg(sch); if (!s) return false;
  const f = Object.assign(document.createElement('iframe'), { style: 'position:fixed;width:0;height:0;border:0' });
  document.body.append(f);
  const d = f.contentDocument; d.open(); d.write(`<!doctype html><title>Timeline</title><style>@page{size:landscape;margin:10mm}body{margin:0}svg{width:100%;height:auto}</style>${s}`); d.close();
  setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 2000); }, 200);
  return true;
}
