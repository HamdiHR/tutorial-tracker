import test from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES } from '../web/src/templates.js';
import { importMarkdown } from '../hosted/import-md.js';
import { validatePack } from '../hosted/pack.js';

test('every template imports cleanly with a well-structured, valid pack', () => {
  assert.ok(TEMPLATES.length >= 2);
  for (const tpl of TEMPLATES) {
    const r = importMarkdown(tpl.text);
    assert.ok(r.report.ok, `${tpl.id}: ${r.report.errors.join()}`);
    assert.ok(validatePack(r.pack).ok, tpl.id);
    assert.ok(r.report.confidence >= 0.8, `${tpl.id} confidence ${r.report.confidence}`);
    assert.equal(r.report.counts.sprints, 2, tpl.id);
    assert.ok(r.report.counts.steps >= 4, tpl.id);
    assert.deepEqual(r.report.warnings, [], tpl.id);
  }
  assert.ok(importMarkdown(TEMPLATES[0].text).pack.tickets.flatMap((t) => t.steps).some((s) => s.kind === 'verify'), 'the sample has check steps');
});
