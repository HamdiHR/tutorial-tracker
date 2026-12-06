// A pretend AI for trying the import without a key and without spending tokens. It reads the same numbered-line message the real
// providers get and answers in the same JSON shape ({title, blocks:[{start,end,role,title}]}) by simple rules (headings, short title-like
// lines, paragraphs). It can also fail on purpose, so every message and the pause/resume path can be seen.
import { AiError } from './providers.js';

export const DEMO_CHARS = 700; // small windows, so even a short example needs several requests
export const SCENARIOS = [
  { id: 'ok', label: 'Works every time' },
  { id: 'rate', label: 'Rate limit twice (waits, then goes on)' },
  { id: 'truncated', label: 'Answer too long once (asks again in halves)' },
  { id: 'garbage', label: 'One unusable answer (keeps the text, warns)' },
  { id: 'down', label: 'Provider down once (pauses, press Resume)' },
  { id: 'auth', label: 'Wrong key (stops with a clear message)' },
];

export const meter = { requests: 0, failed: 0, tokensIn: 0, tokensOut: 0 };
const state = { scenario: 'ok', left: 0 };
const tokens = (s) => Math.ceil(String(s).length / 3.5);

/** Call once when a run starts from the beginning (not when resuming). */
export function arm(scenario) {
  state.scenario = scenario; state.left = scenario === 'rate' ? 2 : scenario === 'down' || scenario === 'truncated' || scenario === 'garbage' ? 1 : scenario === 'auth' ? 1 : 0;
  Object.assign(meter, { requests: 0, failed: 0, tokensIn: 0, tokensOut: 0 });
}

const tidy = (s) => s.replace(/^#+\s*/, '').replace(/^([-*+]|\d+[.)])\s+/, '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);

/** The rules. lines: [{n, text}] of one window. */
export function answer(lines) {
  const prevBlank = (i) => i === 0 || !lines[i - 1].text.trim();
  const units = [];
  let title = '';
  lines.forEach((l, i) => {
    const t = l.text.trim(); if (!t) return;
    const h = /^(#{1,6})\s/.exec(t);
    let role = null;
    if (!h && !title && l.n === 1 && t.length <= 60 && !/[.:;,!?]$/.test(t)) { title = tidy(t); return; } // the first short line of notes is their title
    if (h) {
      const lv = h[1].length;
      if (lv === 1 && !title && l.n === 1) title = tidy(t);
      role = lv === 1 ? 'sprint' : lv === 2 ? 'ticket' : 'step';
    } else if (/^(week|part|chapter|module|day|phase|sprint)\s*\d+/i.test(t) && prevBlank(i)) role = 'sprint';
    else if (prevBlank(i) && t.length <= 60 && !/[.:;,!?]$/.test(t) && !/^([-*+]|\d+[.)])\s/.test(t) && i + 1 < lines.length && lines[i + 1].text.trim()) role = 'ticket';
    else if (prevBlank(i)) role = 'step';
    else return;
    const prev = units[units.length - 1];
    if (!h && prev?.fromHeading && !prev.body && role !== 'sprint') { prev.body = true; return; } // the text under a heading belongs to it
    units.push({ fromHeading: !!h, n: l.n, role: role === 'step' && /^(#+\s*)?(check|verify|test|✅)/i.test(t) ? 'verify' : role, title: tidy(t) });
  });
  const last = lines.length ? lines[lines.length - 1].n : 0;
  const blocks = units.map((u, i) => ({ start: u.n, end: (units[i + 1]?.n ?? last + 1) - 1, role: u.role, title: u.title }));
  return { title, blocks };
}

/** The ask() the import job calls instead of a real provider. */
export function makeDemoAsk({ delay = 300 } = {}) {
  return async (messages, { signal } = {}) => {
    const user = messages[messages.length - 1].content;
    meter.requests++; meter.tokensIn += tokens(messages.map((m) => m.content).join(''));
    if (delay) await new Promise((res, rej) => { const t = setTimeout(res, delay); signal?.addEventListener('abort', () => { clearTimeout(t); rej(new AiError('cancelled', 'Cancelled.')); }, { once: true }); });
    const fail = (e) => { meter.failed++; throw e; };
    if (state.left > 0) {
      if (state.scenario === 'rate') { state.left--; fail(new AiError('rate', 'The simulated AI says: too many requests.', { retryAfterMs: 1200 })); }
      if (state.scenario === 'down') { state.left--; fail(new AiError('server', 'The simulated AI is down (on purpose). Press Resume.')); }
      if (state.scenario === 'truncated') { state.left--; fail(new AiError('truncated', 'The simulated answer was cut off.')); }
      if (state.scenario === 'auth') fail(new AiError('auth', 'The simulated AI refused the key (on purpose).'));
      if (state.scenario === 'garbage') { state.left--; meter.tokensOut += 10; return { title: '', blocks: [{ start: 'x', end: 'y', role: '?' }] }; }
    }
    const body = user.slice(user.indexOf('<document>') + 10, user.indexOf('</document>'));
    const lines = body.split('\n').map((s) => { const m = /^(\d+)\| ?(.*)$/.exec(s); return m ? { n: +m[1], text: m[2] } : null; }).filter(Boolean);
    const res = answer(lines);
    meter.tokensOut += tokens(JSON.stringify(res));
    return res;
  };
}

// "Try the demo" buttons on other screens ask the import screen to start in demo mode.
let wanted = false;
export const wantDemo = () => { wanted = true; };
export const takeDemoWanted = () => { const w = wanted; wanted = false; return w; };
