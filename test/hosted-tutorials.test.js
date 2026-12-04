// Phase 2 server side: the same app API per tutorial (/api/t/<id>/...), the library list, content built from a stored pack.
// Real handler + real SQL (local Postgres) behind the fake Supabase. Skipped when Postgres is not reachable (see hosted.test.js).
import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHosted } from '../hosted/handler.js';
import { startFake, psql, SERVICE, ANON } from '../hosted/test/fake-supabase.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pgOk = false;
try { execFileSync('psql', ['-X', '-A', '-t', '-d', 'tt_test', '-c', 'select 1 from tt_library() limit 0'], { stdio: 'pipe' }); pgOk = true; } catch (e) { pgOk = /not signed in|uid/i.test(String(e.stderr)); }
const t = pgOk ? test : test.skip;

const A = '31111111-1111-1111-1111-111111111111', B = '32222222-2222-2222-2222-222222222222';
const T2 = '00000000-0000-4000-8000-0000000000e2', T3 = '00000000-0000-4000-8000-0000000000e3', BUILTIN = '00000000-0000-4000-8000-000000000001';
const tok = (id, email) => `test.${id}.${email}`;
const pack = {
  schema: 1, title: 'Tiny tutorial', description: 'two sprints',
  sprints: [{ id: 'S1', title: 'First', ord: 1 }, { id: 'S2', title: 'Second', ord: 2 }],
  tickets: [
    { id: 'S1-T01', sprint: 'S1', ord: 0, kind: 'ticket', title: 'Install', headingRaw: 'S1-T01 Install', steps: [
      { key: 'a', ord: 0, kind: 'step', title: 'Download it', body: 'Get the file.\n\n```bash\necho hi\n```' }, { key: 'b', ord: 1, kind: 'verify', title: 'Check', body: 'Run it.' } ] },
    { id: 'S2-T01', sprint: 'S2', ord: 0, kind: 'ticket', title: 'Use', headingRaw: 'S2-T01 Use', steps: [{ key: 'a', ord: 0, kind: 'step', title: 'Try', body: 'Try it out.' }] },
  ],
};

t('hosted: several tutorials, built from stored packs, kept apart', async () => {
  psql(`TRUNCATE tt_user_steps, tt_user_tickets, tt_drift, tt_step_versions, tt_activity, tt_badges, tt_meta, tt_profiles, tt_allowed_emails, tt_enrollments, tt_quota, tt_ops;
        DELETE FROM tt_tutorial_versions WHERE tutorial_id <> '${BUILTIN}'; DELETE FROM tt_tutorials WHERE NOT builtin; DELETE FROM auth.users;
        INSERT INTO tt_allowed_emails (email, role) VALUES ('a@x.com','owner'), ('b@x.com','member');
        INSERT INTO auth.users (id, email) VALUES ('${A}','a@x.com'), ('${B}','b@x.com');
        INSERT INTO tt_tutorials (id, owner_id, slug, title, latest_version) VALUES ('${T2}','${A}','tiny','Tiny tutorial', 1), ('${T3}','${B}','bs','B''s tutorial', 0);
        INSERT INTO tt_enrollments (user_id, tutorial_id) VALUES ('${A}','${T2}'), ('${B}','${T3}');`);
  psql(`INSERT INTO tt_tutorial_versions (tutorial_id, version, pack, content_hash) VALUES ('${T2}', 1, :'p'::jsonb, 'h');`, { vars: { p: JSON.stringify(pack) } });
  const fake = await startFake();
  const app = createHosted({ env: { SUPABASE_URL: fake.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE }, contentPath: path.join(ROOT, 'hosted/content.db'), version: 't' });
  const call = async (token, method, url, body = {}, headers = {}) => {
    try { return await app.handle(method, url, { authorization: `Bearer ${token}`, ...headers }, body); }
    catch (e) { return { status: e.status ?? 500, json: { error: e.message } }; }
  };
  const a = tok(A, 'a@x.com'), b = tok(B, 'b@x.com');
  try {
    // library: each person sees the tutorials they follow
    const la = (await call(a, 'GET', '/api/tutorials')).json.tutorials, lb = (await call(b, 'GET', '/api/tutorials')).json.tutorials;
    assert.deepEqual(la.map((x) => x.slug).sort(), ['tiny', 'tutorial']);
    assert.deepEqual(lb.map((x) => x.slug).sort(), ['bs', 'tutorial']);
    assert.equal(la.find((x) => x.slug === 'tiny').owned, true); assert.equal(la.find((x) => x.slug === 'tutorial').builtin, true);

    // the second tutorial's content comes from its pack
    const ov = (await call(a, 'GET', `/api/t/${T2}/overview`)).json;
    assert.equal(ov.sprints.length, 2); assert.equal(ov.totals.steps, 3, JSON.stringify(ov.totals));
    assert.deepEqual(ov.sprints.flatMap((s) => s.items).map((i) => i.id), ['S1-T01', 'S2-T01']);
    const tk = (await call(a, 'GET', `/api/t/${T2}/tickets/S1-T01`)).json;
    assert.equal(tk.steps.length, 2); assert.match(tk.steps[0].body, /echo hi/);
    const stepId = tk.steps[0].id;

    // progress in the second tutorial stays there; tutorial #1 is untouched
    const before1 = (await call(a, 'GET', '/api/overview')).json.totals.stepsDone;
    assert.equal((await call(a, 'POST', `/api/t/${T2}/steps/${stepId}/done`, { done: true })).status, 200);
    assert.equal((await call(a, 'PUT', `/api/t/${T2}/steps/${stepId}/note`, { note: 'my note' })).status, 200);
    assert.equal((await call(a, 'GET', `/api/t/${T2}/overview`)).json.totals.stepsDone, 1);
    assert.equal((await call(a, 'GET', '/api/overview')).json.totals.stepsDone, before1, 'tutorial #1 progress did not change');
    assert.equal((await call(a, 'GET', `/api/t/${BUILTIN}/overview`)).json.totals.stepsDone, before1, 'naming tutorial #1 explicitly is the same as the old calls');
    assert.equal((await call(a, 'GET', `/api/t/${T2}/state`)).json.steps.find((s) => s.k === 'a' && s.t === 'S1-T01').note, 'my note');
    assert.ok(!(await call(a, 'GET', '/api/state')).json.steps.some((s) => s.note === 'my note'), 'old state call does not show the second tutorial');
    assert.equal((await call(a, 'GET', `/api/t/${T2}/state`)).json.tutorial.slug, 'tiny');

    // an offline-style save with an operation id works per tutorial and is applied once
    const op = crypto.randomUUID();
    const s1 = await call(a, 'POST', `/api/t/${T2}/steps/${tk.steps[1].id}/done`, { done: true }, { 'x-op-id': op });
    assert.equal(s1.status, 200);
    assert.equal((await call(a, 'GET', `/api/t/${T2}/overview`)).json.totals.stepsDone, 2, 'first save with an operation id is applied');
    const s2 = await call(a, 'POST', `/api/t/${T2}/steps/${tk.steps[1].id}/done`, { done: false }, { 'x-op-id': op });
    assert.equal(s2.status, 200);
    assert.equal((await call(a, 'GET', `/api/t/${T2}/overview`)).json.totals.stepsDone, 2, 'the repeated operation id changed nothing');

    // backup and restore are per tutorial too
    const st = (await call(a, 'GET', `/api/t/${T2}/state`)).json;
    assert.equal((await call(a, 'POST', `/api/t/${T2}/restore`, { state: { app: 'Tutorial Tracker', steps: [{ t: 'S1-T01', k: 'a', done: false, note: 'restored' }, { t: 'NOPE', k: 'x', done: true }], tickets: [], meta: {} } })).json.skipped, 1);
    assert.equal((await call(a, 'GET', `/api/t/${T2}/state`)).json.steps.find((s) => s.k === 'a' && s.t === 'S1-T01').note, 'restored');
    assert.ok(st.steps.length >= 2);

    // walls: not following, unknown, malformed, account routes are not tutorial routes
    assert.equal((await call(b, 'GET', `/api/t/${T2}/overview`)).status, 403, "cannot read another person's tutorial");
    assert.equal((await call(b, 'POST', `/api/t/${T2}/steps/${stepId}/done`, { done: true })).status, 403);
    assert.equal((await call(a, 'GET', `/api/t/${T3}/overview`)).status, 403);
    assert.equal((await call(a, 'GET', '/api/t/not-a-uuid/overview')).status, 404);
    assert.equal((await call(a, 'GET', `/api/t/${T2}/me`)).status, 404);
    assert.equal((await call(a, 'GET', `/api/t/${T2}/admin/people`)).status, 404);
    assert.equal((await call(a, 'GET', `/api/t/${T2}/tutorials`)).status, 404);
    assert.equal((await call(b, 'GET', `/api/t/${T3}/overview`)).status, 409, 'a tutorial with no content yet says so');
    assert.equal((await call(a, 'GET', `/api/t/${'00000000-0000-4000-8000-0000000000ff'}/overview`)).status, 403, 'a tutorial that does not exist looks the same as one you do not follow');

    // a damaged stored pack is refused, never loaded
    psql(`ALTER TABLE tt_tutorial_versions DISABLE TRIGGER USER; UPDATE tt_tutorial_versions SET pack = jsonb_set(pack, '{tickets,0,sprint}', '"ZZ"') WHERE tutorial_id = '${T2}';`);
    const app2 = createHosted({ env: { SUPABASE_URL: fake.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE }, contentPath: path.join(ROOT, 'hosted/content.db'), version: 't' });
    const bad = await app2.handle('GET', `/api/t/${T2}/overview`, { authorization: `Bearer ${a}` }, {}).catch((e) => ({ status: e.status }));
    assert.equal(bad.status, 500);
  } finally { await fake.close(); }
});
