// Phase 3: a tutorial is created from imported markdown. Real handler + real SQL behind the fake Supabase (skipped when Postgres is not reachable).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHosted } from '../hosted/handler.js';
import { importMarkdown } from '../hosted/import-md.js';
import { startFake, psql, SERVICE, ANON } from '../hosted/test/fake-supabase.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pgOk = false;
try { execFileSync('psql', ['-X', '-A', '-t', '-d', 'tt_test', '-c', 'select 1 from pg_proc where proname = \'tt_create_tutorial\''], { stdio: 'pipe' }); pgOk = true; } catch { pgOk = false; }
const t = pgOk ? test : test.skip;
const A = '41111111-1111-1111-1111-111111111111', B = '42222222-2222-2222-2222-222222222222', BUILTIN = '00000000-0000-4000-8000-000000000001';
const tok = (id, email) => `test.${id}.${email}`;
const MD = '# Learn Docker\n\nWelcome.\n\n## Basics\n\n### Install\n\n#### Download\n\nGet it.\n\n#### ✅ Verify\n\nRun `docker -v`.\n\n### Run a container\n\nRun `docker run hello-world`.\n\n## Images\n\n### Build\n\nWrite a Dockerfile.';

t('hosted: create a tutorial from imported markdown, use it, keep it private', async () => {
  psql(`TRUNCATE tt_user_steps, tt_user_tickets, tt_drift, tt_step_versions, tt_activity, tt_badges, tt_meta, tt_profiles, tt_allowed_emails, tt_enrollments, tt_quota, tt_ops;
        DELETE FROM tt_tutorial_versions WHERE tutorial_id <> '${BUILTIN}'; DELETE FROM tt_tutorials WHERE NOT builtin; DELETE FROM auth.users;
        INSERT INTO tt_allowed_emails (email, role) VALUES ('a@x.com','owner'), ('b@x.com','member');
        INSERT INTO auth.users (id, email) VALUES ('${A}','a@x.com'), ('${B}','b@x.com');`);
  const fake = await startFake();
  const app = createHosted({ env: { SUPABASE_URL: fake.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE }, contentPath: path.join(ROOT, 'hosted/content.db'), version: 't' });
  const call = async (token, method, url, body = {}) => {
    try { return await app.handle(method, url, { authorization: `Bearer ${token}` }, body); }
    catch (e) { return { status: e.status ?? 500, json: { error: e.message } }; }
  };
  const a = tok(A, 'a@x.com'), b = tok(B, 'b@x.com');
  try {
    await call(a, 'GET', '/api/me'); await call(b, 'GET', '/api/me'); // first call creates the profile
    const { pack, report } = importMarkdown(MD);
    assert.ok(report.ok, report.errors.join());

    const made = await call(a, 'POST', '/api/tutorials', { pack });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    assert.equal(made.json.slug, 'learn-docker'); assert.equal(made.json.title, 'Learn Docker'); assert.equal(made.json.owned, true);
    const id = made.json.id;

    // it is in my library, the second call with the same title gets its own address
    const again = await call(a, 'POST', '/api/tutorials', { pack });
    assert.equal(again.json.slug, 'learn-docker-2');
    const lib = (await call(a, 'GET', '/api/tutorials')).json.tutorials;
    assert.deepEqual(lib.map((x) => x.slug).sort(), ['learn-docker', 'learn-docker-2', 'tutorial']);

    // its content is the imported pack and the app works on it
    const got = (await call(a, 'GET', `/api/t/${id}/pack`)).json;
    assert.equal(got.version, 1); assert.deepEqual(got.pack.sprints.map((s) => s.title), ['Basics', 'Images']);
    const ov = (await call(a, 'GET', `/api/t/${id}/overview`)).json;
    assert.equal(ov.sprints.length, 2);
    assert.equal(ov.totals.steps, pack.tickets.reduce((n, x) => n + (x.kind === 'ref' ? 0 : x.steps.length), 0));
    const ticket = (await call(a, 'GET', `/api/t/${id}/tickets/S1-install`)).json;
    assert.deepEqual(ticket.steps.map((s) => s.title), ['Download', '✅ Verify']);
    assert.match(ticket.steps[1].body, /docker -v/);
    const tick = await call(a, 'POST', `/api/t/${id}/steps/${ticket.steps[0].id}/done`, { done: true });
    assert.equal(tick.status, 200, JSON.stringify(tick));
    assert.equal((await call(a, 'GET', `/api/t/${id}/overview`)).json.totals.stepsDone, 1);
    assert.equal((await call(a, 'GET', '/api/overview')).json.totals.stepsDone, 0, 'tutorial #1 is untouched');

    // privacy: another person sees nothing of it
    assert.deepEqual((await call(b, 'GET', '/api/tutorials')).json.tutorials.map((x) => x.slug), ['tutorial']);
    assert.equal((await call(b, 'GET', `/api/t/${id}/pack`)).status, 403);
    assert.equal((await call(b, 'GET', `/api/t/${id}/overview`)).status, 403);

    // bad input is refused with a readable message and stores nothing
    const before = psql('SELECT count(*) FROM tt_tutorials;');
    const bad = await call(a, 'POST', '/api/tutorials', { pack: { ...pack, tickets: [{ id: 'x y', sprint: 'nope', title: '', steps: [] }] } });
    assert.equal(bad.status, 400); assert.match(bad.json.error, /cannot be saved/);
    assert.equal((await call(a, 'POST', '/api/tutorials', {})).status, 400);
    assert.equal((await call(a, 'POST', '/api/tutorials', { pack: 'x' })).status, 400);
    assert.equal(psql('SELECT count(*) FROM tt_tutorials;'), before);
    assert.equal((await call(a, 'POST', '/api/tutorials/' + id, { pack })).status >= 400, true, 'no create on a scoped path');

    // the limit speaks plainly
    psql(`INSERT INTO tt_quota (user_id, max_tutorials) VALUES ('${B}', 1) ON CONFLICT (user_id) DO UPDATE SET max_tutorials = 1;`);
    assert.equal((await call(b, 'POST', '/api/tutorials', { pack })).status, 201);
    const limit = await call(b, 'POST', '/api/tutorials', { pack });
    assert.equal(limit.status, 400); assert.match(limit.json.error, /limit of 1 tutorials/);

    // signed out
    assert.equal((await call('bad', 'POST', '/api/tutorials', { pack })).status, 401);
  } finally { await fake.close(); }
});
