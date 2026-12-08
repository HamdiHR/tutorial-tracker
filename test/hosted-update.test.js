// Updating a tutorial: real handler + real SQL behind the fake Supabase (skipped when Postgres is not reachable).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHosted } from '../hosted/handler.js';
import { importMarkdown } from '../hosted/import-md.js';
import { mergePacks } from '../hosted/pack-merge.js';
import { matchPacks } from '../hosted/pack-diff.js';
import { EXAMPLE_FILES, EXAMPLE_FILES_V2 } from '../web/src/example.js';
import { startFake, psql, SERVICE, ANON } from '../hosted/test/fake-supabase.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pgOk = false;
try { execFileSync('psql', ['-X', '-A', '-t', '-d', 'tt_test', '-c', 'select 1 from pg_proc where proname = \'tt_update_tutorial\''], { stdio: 'pipe' }).toString().trim() === '1' && (pgOk = true); } catch { pgOk = false; }
const t = pgOk ? test : test.skip;
const A = '51111111-1111-1111-1111-111111111111', B = '52222222-2222-2222-2222-222222222222', BUILTIN = '00000000-0000-4000-8000-000000000001';
const tok = (id, email) => `test.${id}.${email}`;
const build = (files, title = 'Web basics') => mergePacks(files.map((f) => ({ name: f.name, pack: importMarkdown(f.text).pack })), { title }).pack;

t('hosted: update a tutorial keeps progress where ids match, reports what is lost, owner only, versions are kept', async () => {
  psql(`TRUNCATE tt_user_steps, tt_user_tickets, tt_drift, tt_step_versions, tt_activity, tt_badges, tt_meta, tt_profiles, tt_allowed_emails, tt_enrollments, tt_quota, tt_ops;
        DELETE FROM tt_tutorial_versions WHERE tutorial_id <> '${BUILTIN}'; DELETE FROM tt_tutorials WHERE NOT builtin; DELETE FROM auth.users;
        INSERT INTO tt_allowed_emails (email, role) VALUES ('a@x.com','owner'), ('b@x.com','member');
        INSERT INTO auth.users (id, email) VALUES ('${A}','a@x.com'), ('${B}','b@x.com');`);
  const fake = await startFake();
  const app = createHosted({ env: { SUPABASE_URL: fake.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE }, contentPath: path.join(ROOT, 'hosted/content.db'), version: 'test' });
  const call = async (token, method, url, body = {}) => {
    try { return await app.handle(method, url, { authorization: `Bearer ${token}` }, body); }
    catch (e) { return { status: e.status ?? 500, json: { error: e.message } }; }
  };
  const a = tok(A, 'a@x.com'), b = tok(B, 'b@x.com');
  try {
    await call(a, 'GET', '/api/me'); await call(b, 'GET', '/api/me');
    const v1 = build(EXAMPLE_FILES);
    const made = await call(a, 'POST', '/api/tutorials', { pack: v1 });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const id = made.json.id;

    // tick the first step of "1.1 Browser and HTTP" (it is renamed in v2) and both steps of "3.2 Events" (removed in v2)
    const tick = async (ticketId) => { const tk = (await call(a, 'GET', `/api/t/${id}/tickets/${ticketId}`)).json; for (const s of tk.steps || tk.ticket.steps) assert.equal((await call(a, 'POST', `/api/t/${id}/steps/${s.id}/done`, { done: true })).status, 200); return (tk.steps || tk.ticket.steps).length; };
    const web = v1.tickets.find((x) => x.title === '1.1 Browser and HTTP'), ev = v1.tickets.find((x) => x.title === '3.2 Events');
    const nWeb = await tick(web.id), nEv = await tick(ev.id);

    const { pack: v2, diff } = matchPacks(v1, build(EXAMPLE_FILES_V2));
    assert.ok(diff.tickets.removed.some((x) => x.title === '3.2 Events'));

    // dry run: nothing is written, the numbers say what happens
    const dry = await call(a, 'PUT', `/api/t/${id}/pack`, { pack: v2, dry: true });
    assert.equal(dry.status, 200, JSON.stringify(dry.json));
    assert.deepEqual([dry.json.changed, dry.json.dry, dry.json.version, dry.json.kept_done, dry.json.lost_done], [true, true, 2, nWeb, nEv]);
    assert.equal((await call(a, 'GET', `/api/t/${id}/pack`)).json.version, 1, 'dry run wrote nothing');

    // not the owner, not a pack, not the built-in tutorial
    assert.equal((await call(b, 'PUT', `/api/t/${id}/pack`, { pack: v2 })).status >= 400, true);
    assert.equal((await call(a, 'PUT', `/api/t/${id}/pack`, { pack: { schema: 1, title: 'x' } })).status, 400);
    assert.ok((await call(a, 'PUT', `/api/t/${BUILTIN}/pack`, { pack: v2 })).status >= 400);

    // the real update
    const up = await call(a, 'PUT', `/api/t/${id}/pack`, { pack: v2 });
    assert.equal(up.status, 200, JSON.stringify(up.json));
    assert.deepEqual([up.json.changed, up.json.version, up.json.kept_done, up.json.lost_done], [true, 2, nWeb, nEv]);
    const got = (await call(a, 'GET', `/api/t/${id}/pack`)).json;
    assert.equal(got.version, 2); assert.ok(got.pack.sprints.some((s) => /Projects/.test(s.title)));
    const ov = (await call(a, 'GET', `/api/t/${id}/overview`)).json;
    assert.equal(ov.totals.stepsDone, nWeb, 'ticks on kept steps survive; ticks on removed steps no longer count');
    const renamed = (await call(a, 'GET', `/api/t/${id}/tickets/${web.id}`)).json.ticket;
    assert.match(renamed.title, /How the web works/); assert.equal(renamed.status, 'done', 'the renamed ticket is still done');
    assert.equal((await call(a, 'GET', `/api/t/${id}/tickets/${ev.id}`)).status >= 400, true, 'the removed ticket is gone');
    const lib = (await call(a, 'GET', '/api/tutorials')).json.tutorials.find((x) => x.id === id);
    assert.equal(lib.latest_version, 2);
    assert.equal(psql(`SELECT count(*) FROM tt_tutorial_versions WHERE tutorial_id='${id}'`).trim(), '2', 'the old version is kept');
    assert.equal(psql(`SELECT count(*) FROM tt_user_steps WHERE tutorial_id='${id}' AND done`).trim() >= String(nWeb), true, 'rows of removed steps are kept, not deleted');

    // the same content again changes nothing
    const again = await call(a, 'PUT', `/api/t/${id}/pack`, { pack: v2 });
    assert.deepEqual([again.json.changed, again.json.version], [false, 2]);
    assert.equal(psql(`SELECT count(*) FROM tt_tutorial_versions WHERE tutorial_id='${id}'`).trim(), '2');
  } finally { await fake.close?.(); }
});
