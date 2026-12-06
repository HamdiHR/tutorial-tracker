// "Structure with AI" panel of the import screen. It runs the chunked job from ai/import-job.js with the person's own key
// (kept in this browser, see ai/vault.js) and hands the finished pack back to the import screen, where the usual review editor takes over.
import { h } from './dom.js';
import { PROVIDERS } from './ai/providers.js';
import { vault, loadConfig, idbStore } from './ai/vault.js';
import { runImportJob, estimate } from './ai/import-job.js';
import { makeDemoAsk, arm, meter, SCENARIOS, DEMO_CHARS, takeDemoWanted } from './ai/demo.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** getText/getTitle: current document and title field; onResult({pack, report}) when finished; onReset() when the person goes back to automatic. */
export function aiPanel({ getText, getTitle, onResult, onReset }) {
  const store = idbStore('tt-ai');
  const box = h('details', { class: 'imp-ai', open: true });
  let ctl = null, active = false, armKey = '';
  const demo = { on: takeDemoWanted(), scenario: 'ok' };

  const say = (kids) => box.replaceChildren(h('summary', {}, 'Structure with AI (optional)'), ...[].concat(kids));
  const start = h('button', { class: 'btn', type: 'button', onClick: prepare }, 'Structure this with AI…');
  const demoBox = () => {
    const chk = h('input', { type: 'checkbox', checked: demo.on || undefined, onChange: (e) => { demo.on = e.target.checked; say(intro()); } });
    const sel = h('select', { 'aria-label': 'What the simulated AI does', onChange: (e) => { demo.scenario = e.target.value; armKey = ''; } }, SCENARIOS.map((x) => h('option', { value: x.id, selected: x.id === demo.scenario || undefined }, x.label)));
    return h('div', { class: 'imp-demo-ai' }, h('label', { class: 'small' }, chk, ' Use the simulated AI (demo: no key, no tokens, nothing leaves your browser)'), demo.on ? sel : null);
  };
  const intro = () => [demoBox(),
    h('p', { class: 'muted small' }, 'For documents without clear headings. The AI only marks where each part starts and ends; your text is copied exactly, never rewritten. You review everything before it is saved. Uses your own AI key (Settings).'),
    start];

  async function config() {
    const c = loadConfig();
    if (!c.provider) return { error: 'Add your AI key first in Settings.', settings: true };
    const model = c.models[c.provider] || PROVIDERS[c.provider]?.defaultModel || '';
    if (!model) return { error: 'Choose a model in Settings (press Test my key to pick one).', settings: true };
    return { provider: c.provider, model };
  }
  async function prepare() {
    const text = getText();
    if (!text.trim()) return say([h('p', { class: 'imp-err small' }, 'Paste or load some text first.'), start]);
    if (demo.on) {
      const e = estimate(text, DEMO_CHARS);
      return say([h('p', {}, 'The simulated AI will read your text in ', h('strong', {}, plural(e.requests, 'request')), '. A real run would use about ', `${Math.round(e.inputTokens / 100) / 10}k tokens in and up to ${Math.round(e.outputTokens / 100) / 10}k out; this one uses none.`),
        h('div', { class: 'row gap wrap' }, h('button', { class: 'btn primary', type: 'button', onClick: () => go({ provider: 'demo', model: 'demo' }) }, 'Start the demo'), h('button', { class: 'btn', type: 'button', onClick: () => say(intro()) }, 'Back'))]);
    }
    const c = await config();
    if (c.error) return say([h('p', { class: 'imp-err small' }, c.error + ' '), h('a', { class: 'btn', href: '#/settings' }, 'Open Settings'), ' ', start]);
    const st = await vault.status(c.provider);
    const pass = h('input', { class: 'text-input', type: 'password', autocomplete: 'off', placeholder: 'Your passphrase', 'aria-label': 'Passphrase for your AI key' });
    if (!st.unlocked && !st.saved) return say([h('p', { class: 'imp-err small' }, `No key is saved for ${PROVIDERS[c.provider].label}. `), h('a', { class: 'btn', href: '#/settings' }, 'Open Settings'), ' ', start]);
    const e = estimate(text);
    const free = c.provider === 'openrouter' ? ' Free OpenRouter models allow about 50 requests a day, so a very long document may need a second day (it resumes).' : '';
    say([
      h('p', {}, `This will send your text to ${PROVIDERS[c.provider].label.replace(/ \(.*/, '')} (model ${c.model || 'to be chosen'}) in `, h('strong', {}, plural(e.requests, 'request')),
        `, about ${Math.round(e.inputTokens / 1000)}k tokens in and up to ${Math.round(e.outputTokens / 1000)}k out. You pay your provider (free tiers exist).` + free),
      !st.unlocked && st.mode === 'passphrase' ? pass : null,
      h('div', { class: 'row gap wrap' }, h('button', { class: 'btn primary', type: 'button', onClick: () => go(c, pass.value) }, 'Start'), h('button', { class: 'btn', type: 'button', onClick: () => say(intro()) }, 'Cancel'))]);
  }
  async function go(c, passphrase) {
    const isDemo = c.provider === 'demo';
    let key = 'demo';
    if (!isDemo) {
      try { key = await vault.get(c.provider, passphrase); } catch (e) { return say([h('p', { class: 'imp-err small' }, e.message), start]); }
      if (!key) return say([h('p', { class: 'imp-err small' }, 'Enter your passphrase to unlock the key.'), start]);
    }
    const text0 = getText(), key0 = demo.scenario + '\u0000' + text0;
    if (isDemo && armKey !== key0) { arm(demo.scenario); armKey = key0; } // pressing Resume must not make it fail again
    let model = c.model;
    const bar = h('progress', { max: 1, value: 0, class: 'imp-prog', 'aria-label': 'Progress' });
    const note = h('p', { class: 'muted small', role: 'status' }, 'Starting…');
    ctl = new AbortController(); active = true;
    say([bar, note, h('button', { class: 'btn', type: 'button', onClick: () => ctl.abort() }, 'Cancel (progress is kept)')]);
    const text = getText();
    try {
      const r = await runImportJob(text, { cfg: { provider: c.provider, key, model }, store, ...(isDemo ? { ask: makeDemoAsk(), maxChars: DEMO_CHARS } : {}), signal: ctl.signal, title: getTitle() || undefined,
        onProgress: (p) => { bar.max = p.total; bar.value = p.done; note.textContent = p.note || `Part ${p.done} of ${p.total}`; } });
      active = false;
      if (getText() !== text) return say(intro()); // the document changed while it ran: discard
      if (r.status === 'done') { armKey = ''; onResult({ pack: r.pack, report: r.report }); return say(done(r.report)); }
      if (r.status === 'cancelled') return say([h('p', { class: 'muted small' }, `Stopped after ${r.progress.done} of ${r.progress.total} parts. Starting again continues from there.`), start]);
      return say([h('p', { class: 'imp-warn small' }, `Paused after ${r.progress.done} of ${r.progress.total} parts: ${r.message} Everything done so far is kept.`), h('button', { class: 'btn primary', type: 'button', onClick: () => (demo.on ? go({ provider: 'demo', model: 'demo' }) : prepare()) }, 'Resume')]);
    } catch (e) {
      active = false;
      say([h('p', { class: 'imp-err small' }, e.kind === 'auth' ? e.message + ' Check your key in Settings.' : e.message), h('button', { class: 'btn', type: 'button', onClick: prepare }, 'Try again')]);
    }
  }
  const done = (r) => [
    h('p', { class: 'small' }, (demo.on ? `Simulated run: ${plural(meter.requests, 'request')} (${meter.failed} failed on purpose), about ${meter.tokensIn} tokens in and ${meter.tokensOut} out, as a real run would have used. Real tokens used: 0. ` : '') + `Done in ${plural(r.requests, 'request')}. The AI placed ${r.coverage.aiPlaced}% of your lines itself; ${r.coverage.gapLines ? `${plural(r.coverage.gapLines, 'line')} had to be attached to the part before them. ` : ''}${r.coverage.kept}% of your text is in the result. Review it on the right.`),
    h('button', { class: 'btn', type: 'button', onClick: () => { onReset(); say(intro()); } }, 'Back to automatic structure')];

  say(intro());
  return {
    el: box,
    busy: () => active,
    /** the document changed: any AI result or running job no longer applies */
    reset() { if (active) ctl?.abort(); say(intro()); },
    /** switch the simulated AI on (the demo buttons do this) */
    useDemo() { demo.on = true; say(intro()); },
  };
}
