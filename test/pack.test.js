import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../server/db.js';
import { importFiles, readContentDir } from '../server/importer.js';
import { validatePack, canonicalJson, PACK_LIMITS } from '../hosted/pack.js';
import { dbToPack, loadPack } from '../hosted/pack-sqlite.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const small = () => ({ schema: 1, title: 'T', sprints: [{ id: 'S1', title: 'One' }], tickets: [{ id: 'S1-T1', sprint: 'S1', title: 'A', steps: [{ key: 'a', title: 'x', body: 'hello' }] }] });

test('a minimal pack is valid', () => { const r = validatePack(small()); assert.equal(r.ok, true, r.errors.join('; ')); assert.equal(r.stats.steps, 1); });
test('structure errors are named in plain words', () => {
  const p = small(); p.tickets[0].sprint = 'nope'; p.tickets.push({ ...p.tickets[0], sprint: 'S1' }); p.sprints.push({ id: 'S1', title: 'dup' });
  const r = validatePack(p); assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /not one of the sprints/.test(e)) && r.errors.some((e) => /used twice/.test(e)), r.errors.join(' | '));
  assert.equal(validatePack(null).ok, false); assert.equal(validatePack({ schema: 2 }).ok, false);
});
test('NUL characters, control characters in titles, bad kinds and bad ids are refused', () => {
  for (const mutate of [
    (p) => { p.tickets[0].steps[0].body = 'a\u0000b'; }, (p) => { p.title = 'a\nb'; }, (p) => { p.tickets[0].steps[0].kind = 'evil'; },
    (p) => { p.tickets[0].id = '../x'; }, (p) => { p.tickets[0].dependsOn = ['missing']; }, (p) => { p.lang = 'EN_us!'; }, (p) => { p.tickets[0].steps[0].key = 'a b'; },
  ]) { const p = small(); mutate(p); assert.equal(validatePack(p).ok, false, JSON.stringify(p)); }
});
test('size limits: steps, body and total bytes', () => {
  const p = small(); p.tickets[0].steps = Array.from({ length: PACK_LIMITS.steps + 1 }, (_, i) => ({ key: `k${i}`, title: 't', body: 'b' }));
  assert.match(validatePack(p).errors.join(' '), /at most 3000 steps/);
  const q = small(); q.tickets[0].steps[0].body = 'x'.repeat(PACK_LIMITS.stepBody + 1); assert.equal(validatePack(q).ok, false);
  const big = small(); big.tickets = Array.from({ length: 60 }, (_, i) => ({ id: `T${i}`, sprint: 'S1', title: 't', steps: Array.from({ length: 5 }, (_, j) => ({ key: `k${j}`, title: 't', body: 'y'.repeat(PACK_LIMITS.stepBody - 10) })) }));
  assert.match(validatePack(big).errors.join(' '), /limit is 4 MB/);
});
test('hostile values stay data: html, script and prototype keys never break validation or output', () => {
  const p = small(); p.tickets[0].steps[0].body = '<img src=x onerror=alert(1)> [x](javascript:alert(1))'; p.__proto__ = { polluted: true }; p['constructor'] = 1;
  assert.equal(validatePack(p).ok, true); assert.equal({}.polluted, undefined);
});
test('canonicalJson is stable: key order does not matter', () => {
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: undefined }] }), canonicalJson({ a: [2, { d: 1 }], b: 1 }));
});

test('the real tutorial converts to a valid pack and loads back into IDENTICAL content tables (lossless)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-pack-'));
  const a = openDb(path.join(dir, 'a.db'));
  const files = readContentDir(path.join(root, 'content'));
  assert.ok(files.length > 5, 'content files exist');
  importFiles(a, files);
  const pack = dbToPack(a, { title: 'Built-in tutorial' });
  const v = validatePack(pack);
  assert.equal(v.ok, true, v.errors.join('; '));
  assert.ok(v.stats.steps > 1000 && v.stats.bytes < PACK_LIMITS.bytes, `steps ${v.stats.steps}, ${(v.stats.bytes / 1048576).toFixed(2)} MB`);
  const b = openDb(path.join(dir, 'b.db'));
  loadPack(b, JSON.parse(JSON.stringify(pack)));   // through JSON, as it is stored
  const cols = {
    sprints: 'id, ord, title, file, head', tickets: 'id, sprint_id, ord, kind, title, heading_raw, deferred',
    steps: 'ticket_id, key, ord, kind, title, orig_title, heading_raw, lead, tail, orig_body, body, done, note',
  };
  for (const [t, c] of Object.entries(cols)) {
    const order = t === 'steps' ? 'ticket_id, ord, key' : t === 'tickets' ? 'sprint_id, ord, id' : 'ord, id';
    const ra = a.prepare(`SELECT ${c} FROM ${t} ORDER BY ${order}`).all(), rb = b.prepare(`SELECT ${c} FROM ${t} ORDER BY ${order}`).all();
    assert.equal(rb.length, ra.length, `${t}: row count`);
    assert.deepEqual(rb, ra, `${t}: rows are identical`);
  }
  assert.equal(canonicalJson(dbToPack(b, { title: 'Built-in tutorial' })), canonicalJson(pack), 'pack -> tables -> pack is stable');
  a.close(); b.close(); fs.rmSync(dir, { recursive: true, force: true });
});
