import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { runImportJob } from '../web/src/ai/import-job.js';
import { makeDemoAsk, arm, meter, DEMO_CHARS } from '../web/src/ai/demo.js';
import { EXAMPLE_FILES, MESSY_NOTES } from '../web/src/example.js';
import { importMarkdown } from '../hosted/import-md.js';
import { validatePack } from '../hosted/pack.js';
import { makeZip, crc32 } from '../web/src/zip.js';

const run = (text, extra = {}) => runImportJob(text, { ask: makeDemoAsk({ delay: 0 }), maxChars: DEMO_CHARS, sleep: async () => {}, ...extra });

test('the simulated AI structures the messy notes: 3 sprints, whole text kept, no tokens needed', async () => {
  arm('ok');
  const r = await run(MESSY_NOTES);
  assert.equal(r.status, 'done');
  assert.ok(validatePack(r.pack).ok);
  assert.deepEqual(r.pack.sprints.map((s) => s.title), ['Week 1 - the basics', 'Week 2 - ownership', 'Week 3 - a small project']);
  assert.equal(r.pack.title, 'Notes on learning Rust');
  assert.ok(r.report.requests >= 2, 'small windows need several requests');
  assert.ok(meter.tokensIn > 0 && meter.failed === 0);
  const all = JSON.stringify(r.pack);
  assert.ok(all.includes('Variables are immutable by default'), 'text is copied exactly');
});

test('on the example files the simulated AI agrees with the automatic importer', async () => {
  for (const f of EXAMPLE_FILES) {
    arm('ok');
    const ai = await run(f.text), auto = importMarkdown(f.text);
    assert.equal(ai.status, 'done');
    assert.deepEqual([ai.report.counts.sprints, ai.report.counts.steps], [auto.report.counts.sprints, auto.report.counts.steps], f.name);
    assert.equal(auto.report.ok, true, f.name);
  }
});

test('failure scenarios: rate limit goes on, cut-off answer is asked again, one bad answer warns, provider down pauses then resumes, wrong key stops', async () => {
  arm('rate'); let r = await run(MESSY_NOTES); assert.equal(r.status, 'done'); assert.equal(meter.failed, 2);
  arm('truncated'); r = await run(MESSY_NOTES); assert.equal(r.status, 'done'); assert.equal(meter.failed, 1);
  arm('garbage'); r = await run(MESSY_NOTES); assert.equal(r.status, 'done'); assert.ok(r.report.warnings.some((w) => w.code === 'blocks-dropped'));
  arm('down'); const store = new Map(); const st = { get: async (k) => store.get(k), set: async (k, v) => { store.set(k, v); }, del: async (k) => { store.delete(k); } };
  r = await run(MESSY_NOTES, { store: st }); assert.equal(r.status, 'paused'); assert.equal(r.reason, 'server');
  r = await run(MESSY_NOTES, { store: st }); assert.equal(r.status, 'done', 'resume (not re-armed) finishes');
  arm('auth'); await assert.rejects(run(MESSY_NOTES), (e) => e.kind === 'auth');
});

test('zip: valid archive, names and text come back', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const dir = mkdtempSync(join(tmpdir(), 'zip-')); const file = join(dir, 'a.zip');
  writeFileSync(file, makeZip([{ name: 'web-basics/00-setup.md', text: '# Hé\n' }, { name: 'web-basics/notes.md', text: MESSY_NOTES }]));
  const out = execFileSync('python3', ['-I', '-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print("|".join(z.namelist()));print(z.read("web-basics/00-setup.md").decode().strip())', file]).toString();
  assert.equal(out.trim(), 'web-basics/00-setup.md|web-basics/notes.md\n# Hé');
});
